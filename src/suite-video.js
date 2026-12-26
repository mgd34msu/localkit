// Video Studio: timeline editor over the bundled ffmpeg engine, in the
// house editor chrome. Stack clips on a timeline, trim/speed/volume/fades/
// rotate/flip per clip, crop and place overlay text by dragging on the
// preview, burn in subtitles, then export MP4/WebM/MKV/GIF, MP3 audio, or a
// PNG frame. New Project dialog sets the canvas aspect the timeline is
// letterboxed to. The preview plays the clips one after the other in the
// frame that the export has: sizes, places, lengths and sound levels of both
// come from shared/timeline.js. Rendering is ffmpeg.
import { icon } from './icons.js';
import { andMore, makeAutosaver, storedAs } from './autosave.js';
import { drawSmooth, imageBlob } from './shared/canvas.js';
import { audioArgs, av1Problem, engineTask, isPicture, needTrack, pictureArgs, playableDuration, playedSize, statedLength, storedDuration, tracksOf } from './shared/media.js';
import { correction, FULL_COLORS_FROM, pictureColors, trackIn } from './shared/film-colors.js';
import { filmToShow, webmTrack } from './shared/stated-film.js';
import { pictureAt, pictureTimes } from './shared/picture-times.js';
import { hasSound } from './shared/sound-tracks.js';
import { bindMenus, bindShortcuts, createHistory, esc, fileLinks, fileOffer, goneNote, isGone, keptRows, makeDialog, onFiles, oneStop, reasonOf, sameState, showFiles, showPresets, takeFiles, undoKeys, VIDEOS } from './shared/studio.js';
import { reportEveryNumber } from './shared/number-fields.js';
import { burnSubtitles, readSubtitleFile as readSubtitles } from './shared/subtitles.js';
import { chosenEncoding, convertFile, encodingNote } from './shared/decode.js';
import { showEncodings } from './shared/encoding-choice.js';
import { areaInFile, areaOnScreen, clipLength, endOf, engineLead, exportRate, frameSize, placeInFrame, shownSize, soundLevel, startOf, RATE, textPixels, timelineGraph, timelineLength, videoStyle } from './shared/timeline.js';
import { slug } from './shared/words.js';
import { loadProblem } from './shared/loading.js';
import { openAgain } from './shared/film-again.js';
import { needsCanvas, prepareFilm } from './shared/film-player.js';
import { withLength } from './shared/webm-length.js';
import { filmAddress } from './shared/touch-safari.js';
const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
// 64.5 gives 1:04.5. Whole seconds come without the tenths unless `tenths` asks for them.
const clock = (seconds, tenths = false) => {
  const all = Math.round(Math.max(0, seconds) * 10);
  return `${Math.floor(all / 600)}:${String(Math.floor(all % 600 / 10)).padStart(2, '0')}${tenths || all % 10 ? '.' + all % 10 : ''}`;
};
const clampN = (v, a, b) => Math.min(b, Math.max(a, v));
const milliseconds = seconds => Math.round(seconds * 1000) / 1000;
const isFirefox = 'mozGetMetadata' in HTMLMediaElement.prototype, isSafari = navigator.vendor.startsWith('Apple');
const tenth = number => Math.round(number * 10) / 10;
const NEW_CLIP = { trimStart: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, mute: false, rot: 0, flipH: false, flipV: false, crop: null, cropAspect: '', text: null };
const WHOLE = { x: 0, y: 0, w: 1, h: 1 };
const NEW_TEXT = { str: '', size: 42, color: '#ffffff', x: 0.5, y: 0.85 };
const copyOf = c => ({ ...c, crop: c.crop ? { ...c.crop } : null, text: c.text ? { ...c.text } : null });
// 0.5625 gives '9:16'. Version 1.1.0 stored only the number.
const shapeOf = aspect => {
  let best = [1, 1];
  for (let w = 1; w <= 32; w++) { const h = clampN(Math.round(w / aspect), 1, 32); if (Math.abs(w / h - aspect) < Math.abs(best[0] / best[1] - aspect) - 1e-9) best = [w, h]; }
  return best.join(':');
};
// Whether a file seems to hold AV1 video: its list of tracks names it. The engine takes longer to load than a clip to be
// added, so only these files are shown to it.
const namesAv1 = async file => {
  const text = async (from, to) => new TextDecoder('latin1').decode(await file.slice(from, to).arrayBuffer());
  if ((await text(0, 4)).startsWith('\x1aE')) return (await text(0, 4 * 1024 ** 2)).includes('V_AV1'); // MKV and WebM
  for (let at = 0; at + 16 <= file.size;) { // MP4 and MOV
    const box = new DataView(await file.slice(at, at + 16).arrayBuffer()), stated = box.getUint32(0);
    const size = stated === 1 ? Number(box.getBigUint64(8)) : stated || file.size - at;
    if (box.getUint32(4) === 0x6d6f6f76) return (await text(at, at + Math.min(size, 64 * 1024 ** 2))).includes('av01'); // 'moov'
    if (size < 8) return false;
    at += size;
  }
  return false;
};
const nameList = names => names.slice(0, 4).join(', ') + (names.length > 4 ? ` and ${names.length - 4} more` : '');
const av1Note = names => names.length === 1 ? av1Problem(names[0]) : `${nameList(names)} hold AV1 video, which cannot be decoded here. This does not mean that the files are damaged. Convert them to H.264 or VP9 with another program first, or get them in one of these formats.`;
const MENUS = [
  ['File', [['New project…', 'create'], ['Add clips…', 'add'], ['Clear timeline', 'clear'], ['Export settings…', 'exp-settings'], ['Export timeline', 'export'], ['Export audio (MP3)', 'export-audio'], ['Save frame (PNG)', 'frame']]],
  ['Edit', [['Undo', 'undo'], ['Redo', 'redo'], ['Duplicate clip', 'dup'], ['Remove clip', 'del']]],
  ['Clip', [['Rotate left', 'rotl'], ['Rotate right', 'rotr'], ['Flip horizontal', 'fliph'], ['Flip vertical', 'flipv'], ['Move clip left', 'left'], ['Move clip right', 'right'], ['Crop tool', 'tool:crop'], ['Text tool', 'tool:text']]],
  ['View', [['Preview fit', 'pv:fit'], ['Preview 50%', 'pv:50'], ['Preview 100%', 'pv:100'], ['Hand tool', 'tool:hand']]],
  ['Project', [['Load subtitles…', 'subs'], ['Toggle burn subtitles', 'burn-subs']]],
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
              <div class="video-picture" data-picture hidden><video data-preview playsinline></video></div>
              <svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="film-colors" color-interpolation-filters="sRGB" x="0" y="0" width="1" height="1"><feColorMatrix data-film-colors values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0"/></filter></svg>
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
        <div class="timeline" data-timeline role="listbox" aria-orientation="horizontal" aria-label="Timeline clips"></div>
        <p class="hint">Click a card to select it, drag it to reorder. With the keyboard, arrows select, Shift with an arrow moves and Delete removes the clip.</p>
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
            <label>Audio fade in (s) <input type="number" data-fade-in value="0" min="0" max="30" step="0.5"></label>
            <label>Audio fade out (s) <input type="number" data-fade-out value="0" min="0" max="30" step="0.5"></label>
            <label class="switch"><input type="checkbox" data-mute><span></span> Mute clip audio</label>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-rot="-90">Rotate left</button>
              <button type="button" class="button secondary-button" data-rot="90">Rotate right</button>
              <button type="button" class="button secondary-button" data-flip="h">Flip H</button>
              <button type="button" class="button secondary-button" data-flip="v">Flip V</button>
            </div>
            <p class="hint">The preview shows and plays the clips as they are exported.</p>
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
            <div class="widget-controls">
              <label>Left % <input type="number" data-crop-x value="0" min="0" max="98" step="1"></label>
              <label>Top % <input type="number" data-crop-y value="0" min="0" max="98" step="1"></label>
            </div>
            <div class="widget-controls">
              <label>Width % <input type="number" data-crop-w value="100" min="2" max="100" step="1"></label>
              <label>Height % <input type="number" data-crop-h value="100" min="2" max="100" step="1"></label>
            </div>
            <p class="hint">Drag a rectangle on the preview or enter its place and size. An aspect preset crops to the largest area with that ratio and keeps it. On a touch screen, press Drag crop on preview first.</p>
          </div>
          <div data-opt-video="text" hidden>
            <label>Overlay text <input type="text" data-overlay-text placeholder="Lower-third text"></label>
            <label>Text size <input type="number" data-overlay-size value="42" min="10" max="200"></label>
            <label>Text color <input type="color" data-overlay-color value="#ffffff"></label>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-place-text aria-pressed="false">Place text (drag on preview)</button>
              <button type="button" class="button secondary-button" data-clear-text>Clear text</button>
            </div>
            <div class="widget-controls">
              <label>Middle from the left % <input type="number" data-text-x value="50" min="0" max="100" step="1"></label>
              <label>Middle from the top % <input type="number" data-text-y value="85" min="0" max="100" step="1"></label>
            </div>
            <p class="hint">Drag the text on the preview to move it, or enter its place. The size is in pixels at 720p and grows with the export.</p>
          </div>
          <div data-opt-video="hand" hidden>
            <p class="hint">Hand tool: drag to pan the preview when zoomed past Fit.</p>
          </div>
        </div>
        <div class="editor-group"><strong>Project</strong>
          <p class="muted" data-project-info>No project aspect set; exports letterbox to the first clip.</p>
          <label>Add clips <input type="file" accept="${VIDEOS}" multiple data-add-clips></label>
          <label>Subtitles (.srt, .vtt, .ass) <input type="file" accept=".srt,.vtt,.ass" data-sub-file></label>
          <div class="encoding-choices" data-encodings hidden></div>
          <label class="switch"><input type="checkbox" data-burn-subs><span></span> Burn subtitles</label>
          <p class="hint">Subtitles are in the export and in saved frames, not in the preview.</p>
          <div class="widget-controls">
            <button type="button" class="button secondary-button" data-create-open>New project…</button>
            <button type="button" class="button secondary-button" data-clear-clips>Clear timeline</button>
          </div>
        </div>
        <div class="editor-group"><strong>Export</strong>
          <label>Resolution <select data-resolution><option value="orig">Original</option><option value="1080">1080p</option><option value="720">720p</option><option value="480">480p</option></select></label>
          <label>Format <select data-format><option value="mp4">MP4</option><option value="webm">WebM</option><option value="mkv">MKV</option><option value="gif">GIF</option></select></label>
          <label>Frame rate <select data-fps><option value="auto">Like the clips</option>${[24, 25, 30, 50, 60].map(rate => `<option value="${rate}">${rate} pictures per second</option>`).join('')}</select></label>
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
            <button type="button" role="tab" data-create-tab="aspect" aria-selected="true">Aspect</button>
            <button type="button" role="tab" data-create-tab="custom" aria-selected="false">Custom</button>
          </div>
          <div class="create-presets" data-create-presets></div>
          <p class="hint" data-create-summary></p>
        </div>
        <div>
          <label>Project name <input type="text" data-create-name value="Untitled video"></label>
          <label>Aspect width <input type="number" data-create-aw min="1" max="32" step="1" value="16"></label>
          <label>Aspect height <input type="number" data-create-ah min="1" max="32" step="1" value="9"></label>
          <label>Export size <select data-create-res><option value="1080">1080p</option><option value="720">720p</option><option value="480">480p</option><option value="orig">Match first clip</option></select></label>
          <p class="hint">Clips are scaled and letterboxed to this aspect on export. Creating a project starts an empty timeline. The current one stays as an earlier project.</p>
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
  const say = text => { status.textContent = oneStop(text); };
  // The export settings are in a dialog that is mostly closed, so the menu bar shows the link as well.
  const links = fileLinks(), offer = fileOffer(links, $('[data-export-link]'), $('[data-export-result]'));
  const video = $('[data-preview]');
  const stage = $('[data-stage]');
  const wrap = $('[data-preview-wrap]');
  const timeline = $('[data-timeline]');
  let clips = [];
  let selected = -1;
  const recent = new Set(); // the keys of the clips that were shown, the last one at the end
  let lastKey = 0; // of the clips: tells them apart when Undo brings back an older state
  let subFile = null;
  let controller = new AbortController();
  let drag = null; // { kind: 'pan', 'crop' or 'text', … } while a pointer is down on the preview
  let dragged = null; // key of the clip whose card is being dragged
  let placingText = false;
  let cropArmed = false;
  let typing = null; // the field of the clip panel that the user is typing in
  reportEveryNumber(host);
  let videoTool = 'select';
  let project = null; // {name, aspect: number|null, shape: '16:9'}
  const clip = () => clips[selected] || null;
  let shown = null; // the file in the preview, the only one that has a link
  let shownAt = null; // the time of the picture on the screen, which can be a little before the playhead
  // What the player gets for a file. In a recording that does not state its length, WebKit on Linux jumps to no place behind the
  // part that it has read, so the length is written in. Other films would have other colors or times, see filmToShow(). The export
  // reads the file itself.
  const played = new WeakMap(), toShow = new WeakMap();
  const playedAs = async file => {
    if (!played.has(file)) {
      const whole = await withLength(file).catch(() => file), known = whole === file ? await filmToShow(file, { from: FULL_COLORS_FROM, fromStart: isFirefox }).catch(() => null) : null;
      toShow.set(file, known);
      played.set(file, known?.film || whole);
    }
    return played.get(file);
  };
  const showFile = (file, from) => {
    if (file === shown) return;
    shown = file;
    shownAt = null;
    if (file) { prepareFilm(video, file); video.src = filmAddress(links.url(played.get(file) || file, 'clip'), pictureNear(file, from)); return; }
    video.removeAttribute('src');
    video.load();
    links.release('clip');
  };
  // Files are read one after the other, so that many large ones do not all play at the same time. `unread` are the chosen
  // files whose turn has not ended.
  let reading = new AbortController(), unread = [], turn = Promise.resolve();
  // For another project: files that were chosen for the one before do not get into it. Returns a sentence about them.
  const stopReading = () => {
    const names = unread.map(file => file.name), one = names.length === 1;
    reading.abort();
    [reading, unread, turn] = [new AbortController(), [], Promise.resolve()];
    return names.length ? ` Not added, because ${one ? 'it was' : 'they were'} still being read: ${nameList(names)}. Add ${one ? 'it' : 'them'} again.` : '';
  };
  const history = createHistory({
    capture: () => ({ clips: clips.map(copyOf), selected, settings: { ...readFields(), subFile } }),
    // Selecting another clip is no step of its own.
    same: (a, b) => sameState(a.clips, b.clips) && sameState(a.settings, b.settings),
    restore(state) {
      const { subFile: subtitles, ...fields } = state.settings;
      writeFields(fields);
      if (subtitles !== subFile) setSubtitles(subtitles);
      const before = new Map(clips.map(c => [c.key, c])), shown = clip(), at = video.currentTime;
      clips = state.clips.map(copyOf);
      // The clip that changed or came back is shown, of several the one that was shown last, otherwise the one that is shown now.
      const changed = clips.filter(c => !sameState(before.get(c.key), c)).map(c => c.key), last = [...recent].findLast(key => changed.includes(key)) ?? changed[0] ?? shown?.key;
      const place = clips.findIndex(c => c.key === last);
      select(place >= 0 ? place : clampN(selected, 0, clips.length - 1));
      if (clip()?.key === shown?.key && at >= startOf(clip() || {})) goTo(at);
    },
    onChange: () => offer.clear(),
  });
  const undo = () => { const label = history.steps[history.index]; if (history.canUndo && history.undo()) say('Undo: ' + label); else say('Nothing to undo.'); };
  const redo = () => { if (history.canRedo && history.redo()) say('Redo: ' + history.steps[history.index]); else say('Nothing to redo.'); };
  // The settings of the project, as its history and its stored copy hold them. A new project starts with NEW_FIELDS.
  const FIELDS = { resolution: '[data-resolution]', format: '[data-format]', fps: '[data-fps]', crf: '[data-crf]', exportName: '[data-export-name]' };
  const NEW_FIELDS = { resolution: 'orig', format: 'mp4', fps: 'auto', crf: '23', exportName: 'video-studio', burnSubs: false };
  const readFields = () => ({ ...Object.fromEntries(Object.entries(FIELDS).map(([name, sel]) => [name, $(sel).value])), burnSubs: $('[data-burn-subs]').checked });
  const writeFields = fields => {
    for (const [name, sel] of Object.entries(FIELDS)) if ($(sel).value !== String(fields[name])) $(sel).value = fields[name];
    $('[data-burn-subs]').checked = Boolean(fields.burnSubs);
  };
  const frameNow = () => frameSize(clips, { aspect: project?.aspect, height: $('[data-resolution]').value });
  const showProject = () => {
    const height = $('[data-resolution]').value, size = frameNow();
    $('[data-project-info]').textContent = (project
      ? `Project "${project.name}" · ${project.aspect ? `aspect ${project.shape || shapeOf(project.aspect)} ${height === 'orig' ? 'at the height of the first clip' : `at ${height}p`}` : 'matches first clip'}.`
      : 'No project aspect set; exports letterbox to the first clip.') + (clips.length ? ` Export size ${size.w} × ${size.h}.` : '');
  };
  const autosave = makeAutosaver('autosave-video', {
    host, say,
    // Clips of one source file share a stored file. Version 1.1.0 stored the clips by position and without a fileId.
    capture: file => ({
      clips: clips.map(({ file: source, key, ...c }) => ({ ...copyOf(c), fileId: file('clip', source, storedAs(source)) })),
      selected, project, subName: subFile ? subFile.name : null, ...(subFile && { subFile: file('subs', subFile, storedAs(subFile)) }),
      fields: readFields(), fadesAsHeard: true,
    }),
    title: ({ clips: list = [], project: own }) => list.length ? own?.name || andMore(list.map(c => c.name || 'Clip')) : '',
    // Undo and Redo need the files of removed clips, and subtitles that were replaced.
    keep: () => history.states.flatMap(step => [...step.clips.map(c => c.file), ...(step.settings.subFile ? [step.settings.subFile] : [])]),
    async restore(state, session) {
      const unreadNote = stopReading();
      say('Opening the project…');
      project = state.project || null;
      setSubtitles(null);
      clips = [];
      select(-1);
      forgetDownload();
      writeFields({ ...NEW_FIELDS, ...Object.fromEntries(Object.entries(state.fields || {}).filter(([, value]) => value != null)) });
      history.reset();
      showProject();
      const restored = [], files = new Map(), list = state.clips || [];
      for (const [i, { fileId, ...meta }] of list.entries()) {
        const name = fileId || `video-clip-${i}`;
        if (!files.has(name)) {
          const blob = await session.file(name);
          if (session.stopped) return;
          if (!blob?.size) continue;
          files.set(name, new File([blob], meta.name || `clip-${i + 1}`, { type: blob.type || 'video/mp4' }));
          session.link(files.get(name), name);
        }
        const file = files.get(name);
        await playedAs(file);
        if (session.stopped) return;
        const c = { ...NEW_CLIP, ...meta, key: ++lastKey, file };
        // Version 1.1.0 stored browser recordings without their length and the end that follows from it, and no clip
        // with the information whether it has sound.
        if (!(c.duration > 0 && Number.isFinite(c.duration))) {
          c.duration = (await probeVideo(file).catch(() => null))?.duration || 0;
          if (session.stopped) return;
          c.trimEnd = c.trimEnd > (c.trimStart || 0) ? Math.min(c.trimEnd, c.duration || Infinity) : c.duration;
        }
        c.sound ??= await hasSound(file).catch(() => undefined);
        // Earlier versions divided the fades by the speed.
        if (!state.fadesAsHeard) for (const fade of ['fadeIn', 'fadeOut']) c[fade] = (c[fade] || 0) / (c.speed || 1);
        restored.push(c);
      }
      let subNote = '';
      if (state.subName) {
        const name = state.subFile || 'video-subs', blob = await session.file(name);
        if (session.stopped) return;
        if (blob && !subFile) {
          setSubtitles(new File([blob], state.subName, { type: blob.type || 'text/plain' }));
          session.link(subFile, name);
        } else if (!blob) subNote = ` The subtitle file ${state.subName} is no longer stored.`;
      }
      if (session.stopped) return;
      // What the user has added in the meantime comes after them, also for Undo.
      const added = clips, now = selected;
      clips = restored;
      history.reset();
      if (added.length) {
        clips = [...restored, ...added];
        history.commit('Add clips');
      }
      select(added.length ? Math.max(0, now) + restored.length : clampN(state.selected ?? 0, 0, clips.length - 1));
      const gone = list.length - restored.length;
      say((restored.length || !gone ? `Restored your autosaved timeline.${gone ? ` The ${gone === 1 ? 'file of 1 clip is' : `files of ${gone} clips are`} no longer stored.` : ''}` : 'The clips of your autosaved timeline are no longer stored. Add them again.') + subNote + unreadNote);
    },
  });

  // ---- Reading files
  // What the lists in a file say about its pictures, see pictureTimes(), or null. The beginning is enough for most questions.
  const lists = new WeakMap(), beginnings = new WeakMap();
  const listOf = file => {
    if (!lists.has(file)) lists.set(file, pictureTimes(file).catch(() => null));
    return lists.get(file);
  };
  const beginningOf = file => {
    if (!beginnings.has(file)) beginnings.set(file, pictureTimes(file, 4 * 1024 ** 2).catch(() => null).then(list => list || listOf(file)));
    return beginnings.get(file);
  };
  // How much later than in the file the browser shows the pictures. Firefox counts from the beginning of the content, others
  // keep the times in the file, and Safari does the one or the other. `shown` is the time at which the browser shows the first
  // picture, if it tells, and `fromStart` whether it counts from the beginning.
  // Firefox leaves out the first moment of some sounds, so there the time that it tells counts when it is near one of these.
  const shiftOf = ({ times: [first], begin }, shown, fromStart = isFirefox) => {
    if (!fromStart) return 0;
    const near = isFirefox ? [-begin, -first, 0].find(by => Math.abs(first + by - shown) < 0.005) : undefined;
    return near === undefined ? -begin : Math.abs(first + near - shown) < 0.0005 ? near : shown - first;
  };
  // `start` is the time at which the browser shows the first picture, and `sure` whether it can be remembered.
  const probeVideo = file => new Promise((resolve, reject) => {
    const v = document.createElement('video');
    openAgain(v);
    v.preload = 'auto';
    v.muted = true;
    let url;
    const done = () => { URL.revokeObjectURL(url); v.removeAttribute('src'); };
    // The time that the browser tells for the picture on the screen, or undefined after so many milliseconds.
    const next = () => new Promise(found => { v.requestVideoFrameCallback?.((_, picture) => found(picture.mediaTime)); }), first = next();
    const told = (picture, most) => Promise.race([picture, new Promise(late => { v.onerror = () => late(); setTimeout(late, most); })]);
    v.onloadedmetadata = async () => {
      const { videoWidth: w, videoHeight: h } = v;
      v.onerror = null; // Safari without AV1 reports the missing decoder only now.
      try {
        if (await isPicture(v, file)) throw new Error('probe');
        // Most files begin at 0, and then there is nothing to ask. Browsers report no pictures while the tab is hidden, and
        // one that cannot be decoded is no reason to refuse the file.
        let list = w ? await beginningOf(file) : null;
        const isPlain = list && list.times[0] === 0 && list.begin === 0;
        if (list && !isPlain) list = await listOf(file);
        const shown = w && !isPlain && !document.hidden && v.requestVideoFrameCallback ? await told(first, list ? 1500 : 3000) : undefined;
        let fromStart = isFirefox;
        if (list?.begin > 0.02 && shown !== undefined && !isFirefox) {
          // Before the beginning, browsers that keep the times still have the first picture there, or none. The others are
          // past it already, and those tell the time in the file for the place of the jump.
          v.currentTime = Math.min(list.begin, list.end - list.begin) / 2 + 0.0123;
          fromStart = Math.abs(await told(next(), 300) - v.currentTime - list.begin) < 0.005;
          v.currentTime = 0;
        }
        resolve({ duration: await playableDuration(v, file) || 0, w, h, start: list ? list.times[0] + shiftOf(list, shown, fromStart) : shown, sure: Boolean(isPlain) || shown !== undefined });
      } catch (error) { reject(error); }
      done();
    };
    v.onerror = () => { reject(new Error('probe')); done(); };
    playedAs(file).then(blob => { url = URL.createObjectURL(blob); v.src = filmAddress(url); });
  });
  // When the browser shows the first picture of a file. Parts that were cut out of a recording can begin at any time.
  const firstPictures = new WeakMap(), begins = new WeakMap(); // `begins` has those that are known already, for Safari
  const firstPicture = file => {
    if (!firstPictures.has(file)) firstPictures.set(file, probeVideo(file).then(({ start, sure }) => { if (!sure) firstPictures.delete(file); return start; }, () => undefined));
    return firstPictures.get(file);
  };
  // What the lists in a file say, or null, with `shift`: how much later than in the file the browser shows the pictures. One that
  // cannot show them tells no time for the first.
  const placedList = async file => {
    const list = await listOf(file), first = list && await firstPicture(file);
    return list && { ...list, shift: first === undefined ? shiftOf(list) : first - list.times[0] };
  };
  const av1Files = new WeakSet(); // They play here, but the engine cannot export their picture.
  const readClip = async (file, signal) => {
    await playedAs(file);
    let { duration, w, h, start, sure } = await probeVideo(file), hidden = !w, trimStart = 0;
    if (sure) firstPictures.set(file, Promise.resolve(start));
    if (start !== undefined) begins.set(file, start);
    let list = hidden ? null : await beginningOf(file);
    const shift = list ? start - list.times[0] : 0;
    if (start > 0.5 || shift < -0.5) list &&= await listOf(file);
    // The clip begins where the content does, and ends with it: some files state only the length of the content.
    if (list && start > 0.5) {
      if (list.begin + shift > 0.5) trimStart = milliseconds(list.begin + shift);
      duration = milliseconds(Math.max(duration, list.end + shift));
    } else if (shift < -0.5) duration = milliseconds(Math.min(duration, list.end + shift)); // Or the length with the time before it.
    else if (start > 0.5) {
      const [from, to] = await engineTask([file], async job => {
        const begin = -engineLead(await job.probe(), start);
        return [begin, begin + await job.contentEnd()];
      }, { signal, inPlace: true }).catch(error => { if (signal.aborted) throw error; return [start, 0]; });
      if (from > 0.5) trimStart = milliseconds(from);
      if (to > trimStart) duration = milliseconds(Math.max(duration, to));
    }
    if (hidden) {
      // This browser plays only the sound. The engine may know the picture all the same.
      const track = needTrack(await engineTask([file], job => job.probe(), { signal, inPlace: true }), 'video'), size = playedSize(track);
      [w, h] = [Math.round(size.width), Math.round(size.height)];
      if (track.codec_name === 'av1') av1Files.add(file);
    } else if (await namesAv1(file).catch(() => false)) {
      // Without an answer from the engine the list of tracks counts.
      const isAv1 = await engineTask([file], async job => tracksOf(await job.probe()).video[0]?.codec_name === 'av1', { signal, inPlace: true }).catch(error => { if (signal.aborted) throw error; return true; });
      if (isAv1) av1Files.add(file);
    }
    return { ...NEW_CLIP, key: ++lastKey, file, name: file.name, duration, trimStart, trimEnd: duration, w, h, ...(hidden && { hidden }), sound: await hasSound(file).catch(() => undefined) };
  };
  // The pictures on the cards, made one after the other. A file whose picture is waiting, or cannot be made, has an empty one.
  const thumbs = new WeakMap();
  let thumbing = Promise.resolve();
  const makeThumb = file => {
    thumbs.set(file, '');
    thumbing = thumbing.then(async () => {
      if (reading.signal.aborted) return; // The Studio was left.
      const length = clips.find(c => c.file === file)?.duration;
      // The clip was removed meanwhile. Its card asks again when Undo brings it back.
      if (length === undefined) { thumbs.delete(file); return; }
      // Safari draws a video only when it stands in the page and could be seen.
      const v = document.createElement('video'), url = URL.createObjectURL(await playedAs(file));
      openAgain(v);
      v.setAttribute('aria-hidden', 'true');
      v.style.cssText = 'position: fixed; left: 0; top: 0; width: 1px; height: 1px; opacity: 0; pointer-events: none';
      v.toggleAttribute('data-drawn', needsCanvas(file)); // no place on the page
      document.body.append(v);
      const event = (name, most) => new Promise(resolve => { v['on' + name] = resolve; v.onerror = resolve; setTimeout(resolve, most); });
      // On a busy computer the picture comes only some time after `seeked`, and until then the one from before the jump can
      // still come, or nothing is drawn. So the first picture is awaited before the jump, and after it one with another time.
      // Browsers report no pictures while the tab is hidden. That time does not count.
      let shown;
      const watch = () => v.requestVideoFrameCallback?.((_, picture) => { shown = picture.mediaTime; watch(); });
      const picture = async (before, most) => { for (let waited = 0; shown === before && !v.error && !reading.signal.aborted && waited < most; waited += document.hidden ? 0 : 20) await new Promise(done => setTimeout(done, 20)); };
      const most = v.requestVideoFrameCallback ? 3000 : 300;
      try {
        watch();
        v.muted = true;
        v.preload = 'auto';
        v.src = filmAddress(url);
        await event('loadedmetadata', 15000);
        if (v.videoWidth) await picture(undefined, most);
        const before = shown, at = Math.min(length * 0.25, Math.max(0, length - 0.2)), beginning = await beginningOf(file), list = beginning?.times.length > 1 ? beginning : await listOf(file);
        v.currentTime = at;
        await event('seeked', 8000);
        if (v.videoWidth) {
          // A video can still show its first picture there, and then no other one comes.
          const place = list && pictureAt(list.times, at - shiftOf(list, before));
          if (!list || place > 0 || (isSafari && place < 0)) await picture(before, Math.min(most, 2000));
          const canvas = mkCanvas(160, 160 * v.videoHeight / v.videoWidth), ctx = canvas.getContext('2d');
          const draw = () => drawSmooth(ctx, v, 0, 0, canvas.width, canvas.height);
          // Nothing drawn means that there is no picture. When the browser has reported none, black means that too. Without one
          // the card says 'Video'.
          const isThere = () => ctx.getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) => i % 4 === 3 ? shown !== undefined && value > 0 : value > 4);
          draw();
          if (!isThere()) { await picture(undefined, most * 3); draw(); }
          if (isThere()) thumbs.set(file, canvas.toDataURL('image/jpeg', 0.7));
          showCards(clips);
        }
      } finally {
        v.remove();
        v.removeAttribute('src');
        v.load();
        URL.revokeObjectURL(url);
      }
    }).catch(() => {});
  };

  // How the preview has to change the colors of a file that filmToShow() cannot change, because the browser reads its numbers in
  // another way than its pictures were made and than the export shows them, see correction(). Few files need the engine for that.
  const corrections = new WeakMap();
  const correctionOf = async ({ file, w, h, hidden }) => {
    if (hidden || !(/\.(?:webm|mkv)$/i.test(file.name) || (FULL_COLORS_FROM < 720 && Math.min(w, h) < 720))) return '';
    const webm = await webmTrack(file, h);
    if (webm) return correction({ format: { format_name: 'matroska' } }, webm);
    // The others read nothing else in another way.
    if (FULL_COLORS_FROM === 720 || toShow.get(file)?.isRight) return '';
    if (toShow.get(file)?.track) return correction({ format: { format_name: 'mov' } }, toShow.get(file).track);
    if (!corrections.has(file)) corrections.set(file, engineTask([file], async job => { const info = await job.probe(); return correction(info, needTrack(info, 'video')); }, { signal: reading.signal, inPlace: true }).catch(() => { corrections.delete(file); return ''; }));
    return corrections.get(file);
  };
  let colored = null; // the file whose colors the preview shows
  const showColors = async c => {
    if (colored === c.file) return;
    colored = c.file;
    video.style.filter = '';
    const values = await correctionOf(c).catch(() => '');
    if (!values || clip()?.file !== c.file) return;
    $('[data-film-colors]').setAttribute('values', values);
    video.style.filter = 'url(#film-colors)';
  };

  // ---- What the page shows
  const drawn = new WeakMap(); // card -> what is in it
  const showCards = keptRows(timeline, {
    make: () => Object.assign(document.createElement('div'), { className: 'clip-card', draggable: true, title: 'Drag to reorder' }),
    update(card, c, i) {
      if (!thumbs.has(c.file)) makeThumb(c.file);
      const thumb = thumbs.get(c.file), content = `${thumb ? `<img src="${thumb}" alt="">` : '<div class="clip-thumb-ph">Video</div>'}
      <strong>${i + 1}. ${esc(c.name)}</strong>
      <small>${clock(clipLength(c))} · ${c.w}×${c.h}${c.crop ? ' · cropped' : ''}${c.text?.str ? ' · text' : ''}${c.rot ? ` · ${c.rot}°` : ''}${c.speed !== 1 ? ` · ${c.speed}×` : ''}</small>`;
      if (drawn.get(card) !== content) card.innerHTML = content;
      drawn.set(card, content);
      card.dataset.clip = i;
      card.classList.toggle('is-active', i === selected);
      card.setAttribute('role', 'option');
      card.setAttribute('aria-selected', i === selected);
      card.tabIndex = i === Math.max(0, selected) ? 0 : -1;
    },
    empty: '<p class="muted">Timeline empty. Add clips in the Project panel.</p>',
  });
  const renderTimeline = () => {
    const focused = timeline.contains(document.activeElement);
    showCards(clips);
    const card = timeline.querySelector(`[data-clip="${selected}"]`);
    if (focused) card?.focus({ preventScroll: true });
    // On a phone the cards are in one row.
    if (card && (card.offsetLeft < timeline.scrollLeft || card.offsetLeft + card.offsetWidth > timeline.scrollLeft + timeline.clientWidth)) timeline.scrollLeft = card.offsetLeft - 8;
    $('[data-timeline-info]').textContent = clips.length ? `Timeline: ${clips.length} clip${clips.length === 1 ? '' : 's'} · ${clock(timelineLength(clips))} total${selected >= 0 ? ` · clip ${selected + 1} selected` : ''}` : 'Timeline empty.';
  };
  const showFields = () => {
    const c = clip(), { trimStart, speed, volume, fadeIn, fadeOut, mute, text } = c || NEW_CLIP;
    $('[data-clip-info]').textContent = c ? `${c.name} · ${c.w}×${c.h} · ${clock(c.duration)}${c.hidden ? ' · no preview' : ''}${c.sound === false ? ' · no sound' : ''}${c.rot ? ` · rotated ${c.rot}°` : ''}` : 'No clip selected.';
    const values = { 'trim-start': trimStart || 0, 'trim-end': c ? milliseconds(endOf(c)) : 0, speed, volume: Math.round(volume * 100), 'fade-in': fadeIn, 'fade-out': fadeOut, 'overlay-text': text?.str || '', 'text-x': tenth((text || NEW_TEXT).x * 100), 'text-y': tenth((text || NEW_TEXT).y * 100), ...Object.fromEntries(Object.entries(c?.crop ? areaOnScreen(c, c.crop) : WHOLE).map(([side, share]) => ['crop-' + side, tenth(share * 100)])), 'overlay-size': text?.size || NEW_TEXT.size, 'overlay-color': text?.color || NEW_TEXT.color, 'crop-aspect': (c || NEW_CLIP).cropAspect };
    for (const [name, value] of Object.entries(values)) if ($(`[data-${name}]`) !== typing) $(`[data-${name}]`).value = value;
    $('[data-mute]').checked = mute;
    for (const name of ['volume', 'fade-in', 'fade-out', 'mute']) $(`[data-${name}]`).disabled = c?.sound === false;
    for (const side of ['x', 'y']) $(`[data-text-${side}]`).disabled = !text;
    for (const side of ['x', 'y', 'w', 'h', 'aspect']) $(`[data-crop-${side}]`).disabled = !c;
  };
  // Places an element over an area of a frame.
  const setBox = (element, box, frame) => {
    const { style } = element, share = (part, all) => part / all * 100 + '%';
    [style.left, style.top, style.width, style.height] = [share(box.x, frame.w), share(box.y, frame.h), share(box.w, frame.w), share(box.h, frame.h)];
  };
  // The overlay text as a picture, for the preview and for the export: `box` is the place of the letters in the frame,
  // `area` that of the canvas, which also holds the shadow. Only the part inside the frame is drawn.
  const drawText = (text, frame) => {
    const size = textPixels(text, frame), font = `700 ${size}px sans-serif`, canvas = mkCanvas(1, 1), ctx = canvas.getContext('2d');
    ctx.font = font;
    const w = ctx.measureText(text.str).width, h = size * 1.2, box = { x: text.x * frame.w - w / 2, y: text.y * frame.h - h / 2, w, h };
    const from = at => Math.max(0, Math.floor((at - size / 2) / 2) * 2), to = (at, most) => Math.min(most, Math.ceil(at + size / 2));
    const area = { x: from(box.x), y: from(box.y) };
    area.w = canvas.width = Math.max(2, to(box.x + w, frame.w) - area.x);
    area.h = canvas.height = Math.max(2, to(box.y + h, frame.h) - area.y);
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = size / 10;
    ctx.fillStyle = text.color;
    ctx.fillText(text.str, text.x * frame.w - area.x, text.y * frame.h - area.y);
    return { canvas, box, area };
  };
  // The stage is the exported frame. With the crop tool it is the whole picture of the clip, so that any part can be chosen.
  const showPreview = () => {
    const c = clip(), cropping = Boolean(c && videoTool === 'crop'), zoom = $('[data-preview-zoom]').value;
    const frame = cropping ? shownSize(c, { cropped: false }) : frameNow(), text = !cropping && c?.text?.str ? c.text : null;
    stage.style.aspectRatio = `${frame.w} / ${frame.h}`;
    $('[data-zoombox]').style.setProperty('--ratio', frame.w / frame.h);
    $('[data-zoombox]').style.width = zoom === 'fit' ? '' : frame.w * zoom / 100 + 'px';
    $('[data-picture]').hidden = !c;
    if (c) {
      const place = cropping ? { x: 0, y: 0, ...frame } : placeInFrame(c, frame);
      setBox($('[data-picture]'), place, frame);
      Object.assign(video.style, videoStyle(c, place, { cropped: !cropping }));
    }
    const cropBox = $('[data-crop-box]'), area = c?.crop && areaOnScreen(c, c.crop), percent = share => Math.round(share * 100) + '%';
    cropBox.hidden = !(cropping && area);
    if (area) setBox(cropBox, area, { w: 1, h: 1 });
    $('[data-crop-info]').textContent = area ? `Crop ${percent(area.x)},${percent(area.y)} → ${percent(area.x + area.w)},${percent(area.y + area.h)}` : 'No crop set.';
    const marker = $('[data-text-marker]');
    marker.hidden = !text;
    marker.replaceChildren();
    if (text) {
      const { canvas, box, area: drawn } = drawText(text, frame), label = document.createElement('span');
      label.className = 'sr-only';
      label.textContent = text.str;
      marker.append(canvas, label);
      canvas.addEventListener('contextrestored', showPreview);
      setBox(marker, box, frame);
      setBox(canvas, { ...drawn, x: drawn.x - box.x, y: drawn.y - box.y }, box);
    }
  };
  const showTime = () => {
    const c = clip(), at = c ? video.currentTime || 0 : 0;
    const passed = c ? timelineLength(clips.slice(0, selected)) + clampN((at - startOf(c)) / c.speed, 0, clipLength(c)) : 0;
    $('[data-time-display]').textContent = `${clock(at, true)} / ${clock(c?.duration || 0)}${c ? ` · clip ${selected + 1}/${clips.length} · timeline ${clock(passed, true)} / ${clock(timelineLength(clips))}` : ''}`;
    const seek = $('[data-seek]');
    if (playing || document.activeElement !== seek) seek.value = c?.duration > 0 ? String(Math.round(at / c.duration * 1000)) : '0';
    seek.setAttribute('aria-valuetext', `${clock(at, true)} of ${clock(c?.duration || 0)}`);
  };
  const refresh = () => {
    renderTimeline();
    showFields();
    showProject();
    showPreview();
    showTime();
    autosave.schedule();
  };
  // Shows a clip from its start on. Whatever plays stops, unless the playback itself goes on to this clip.
  const select = (i, { going = false } = {}) => {
    if (!going) setPlaying(false);
    const before = clip()?.key;
    selected = clampN(i, -1, clips.length - 1);
    const c = clip();
    if (c?.key !== before) typing = null;
    showFile(c?.file || null, c && startOf(c));
    if (c) {
      recent.delete(c.key);
      recent.add(c.key);
      goTo(startOf(c));
      setSound();
      showColors(c);
    }
    refresh();
  };
  // Changes the selected clip as one step for Undo.
  const edit = (label, change) => {
    const c = clip();
    if (!c) return;
    change(c);
    history.commit(label);
    refresh();
  };

  // ---- Playing: the clips one after the other, with trims, speed and sound as in the export
  let playing = false, nextLook = 0;
  let boost = null; // makes clips louder than 100 %, which a video element cannot
  const setSound = () => {
    const c = clip(), level = soundLevel(c, video.currentTime);
    if (video.playbackRate !== c.speed) video.defaultPlaybackRate = video.playbackRate = c.speed;
    video.muted = Boolean(c.mute);
    video.volume = Math.min(1, level);
    // iPhones and iPads keep the volume of a video at 1, so there the rest is up to the amplifier as well.
    const rest = video.volume ? level / video.volume : 1;
    if (!boost && playing && Math.abs(rest - 1) > 0.001) {
      try {
        const context = new AudioContext(), gain = context.createGain();
        context.createMediaElementSource(video).connect(gain).connect(context.destination);
        boost = { context, gain: gain.gain };
      } catch { boost = { gain: {} }; }
    }
    if (boost) boost.gain.value = rest;
  };
  const isOver = () => video.ended || video.currentTime >= endOf(clip()) - 0.01;
  // For files in which nothing is missing, but the subtitles are longer.
  const contentOf = c => c.sound === false ? `picture of "${c.name}" ends` : `picture and sound of "${c.name}" end`;
  const MAYBE_DAMAGED = 'The file may be damaged or incomplete.';
  const start = () => {
    setSound();
    boost?.context?.resume().catch(() => {});
    video.play().catch(error => {
      // Another clip has taken the place of this one.
      if (error.name === 'AbortError' || !playing) return;
      setPlaying(false);
      say('This browser cannot play this clip.');
    });
  };
  const follow = () => {
    if (!playing) return;
    if (video.error) { stopped(); return; }
    if (!isOver()) { setSound(); showTime(); reached = video.currentTime; reachedAt = performance.now(); return; }
    // At the end of what is there, browsers jump to the length that the file states. Where the page was only busy for a while, as
    // much time has passed. Safari goes on to that length with the last picture on the screen, so there the lists in the file tell
    // the place.
    const c = clip(), slack = 0.5 + 0.3 * c.speed, isJump = video.ended && video.currentTime - reached > (performance.now() - reachedAt) / 1000 * c.speed + slack, at = isJump ? reached : endOf(c);
    if (reached > startOf(c) && (isJump || isSafari)) placedList(c.file).then(list => {
      const last = list ? (list.last ?? list.end) + list.shift : Infinity, place = Math.min(at, last);
      if (place >= endOf(c) - slack) return;
      say(!list || list.isCut || last > at + slack ? `"${c.name}" ends at ${clock(place, true)}, although it states ${clock(c.duration)}. ${MAYBE_DAMAGED}` : `The ${contentOf(c)} at ${clock(place, true)}.`);
    });
    goOn();
  };
  let reached = 0, reachedAt = 0; // how far the clip has played, and when that was
  const goOn = () => {
    reached = 0;
    if (selected === clips.length - 1) { setPlaying(false); showTime(); return; }
    select(selected + 1, { going: true });
    start();
  };
  // The browser gave up in the middle of a clip. A clip that does not play at all is up to start().
  const stopped = () => {
    const c = clip(), at = video.currentTime;
    if (!c || !video.error || at <= startOf(c) + 0.05) return;
    // Firefox gives up a file that was cut off long before its last picture.
    placedList(c.file).then(list => say(`${list?.isCut ? `"${c.name}" ends at ${clock((list.last ?? list.end) + list.shift, true)}, although it states ${clock(c.duration)}. ` : ''}The preview of "${c.name}" stops at ${clock(at, true)}, because the rest cannot be read. ${MAYBE_DAMAGED}`));
    // Only a new link makes the player usable again.
    showFile(null);
    if (playing && selected < clips.length - 1) { goOn(); return; }
    setPlaying(false);
    showFile(c.file, startOf(c));
    goTo(startOf(c));
  };
  video.addEventListener('error', stopped);
  const look = () => {
    follow();
    if (playing) nextLook = requestAnimationFrame(look);
  };
  function setPlaying(on) {
    if (on === playing || (on && !clip())) return;
    playing = on;
    $('[data-play]').textContent = on ? 'Pause' : 'Play';
    cancelAnimationFrame(nextLook);
    if (!on) {
      video.pause();
      boost?.context?.suspend();
      return;
    }
    // At the end of the timeline it starts again with the first clip.
    if (isOver() && selected === clips.length - 1) select(0, { going: true });
    else if (isOver() || video.currentTime < startOf(clip())) goTo(startOf(clip()));
    reached = 0;
    start();
    look();
  }
  // Safari stops at another picture than the one for the playhead.
  const togglePlaying = () => { setPlaying(!playing); if (isSafari && !playing && clip()) goTo(video.currentTime); };
  $('[data-play]').addEventListener('click', togglePlaying);
  $('[data-stop]').addEventListener('click', () => { setPlaying(false); if (clip()) goTo(startOf(clip())); showTime(); });
  // Animation frames stop while the tab is hidden, but these events go on.
  video.addEventListener('timeupdate', () => { if (playing) follow(); else showTime(); });
  video.addEventListener('loadedmetadata', showTime);
  // Paused by the browser, for example with a key of the keyboard or because the headphones were unplugged.
  video.addEventListener('pause', () => { if (playing && video.paused && !video.ended && !video.error) setPlaying(false); });
  // The place that the preview was asked for. `isEarly`: the browser had no picture of the file yet.
  let wish = 0, isEarly = false;
  // Where Safari has no picture yet, such as at the first 20 milliseconds of sound of many files, it shows nothing, and also
  // nothing after the next jump. So it goes to the first picture when that is near, and otherwise jumps twice after such a place.
  let landed = 0, isEmpty = false;
  const pictureNear = (file, seconds) => { const first = begins.get(file); return first > seconds && first - seconds < 0.1 ? first : seconds; };
  const jump = seconds => { landed = video.currentTime = seconds; };
  const goTo = (seconds, isAgain = false) => {
    wish = seconds;
    if (!isAgain) isEarly = video.readyState < 2;
    if (!isSafari) { video.currentTime = seconds; return; }
    const file = clip()?.file, near = pictureNear(file, seconds);
    // At the beginning of a picture, and shortly after it, Safari often still shows the one before.
    jump(near > 0 ? near + 0.001 : near);
    if (file && !begins.has(file)) firstPicture(file).then(begin => {
      begins.set(file, begin);
      if (begin > seconds && wish === seconds && !playing && clip()?.file === file) { isEmpty = true; goTo(seconds); }
    });
  };
  if (isSafari) video.addEventListener('seeked', () => {
    if (video.currentTime < begins.get(shown)) isEmpty = true;
    else if (isEmpty) { isEmpty = false; if (!playing) jump(video.currentTime + 0.001); }
  });
  const playhead = () => isSafari && Math.abs(video.currentTime - landed) < 0.0001 ? wish : video.currentTime || 0;
  // On a busy computer browsers forget a place that was set before they knew the file, and then Firefox goes to none until its
  // first picture. A clip that was started meanwhile plays from the beginning of its file. Some files also state a shorter length
  // than they have, and browsers go no further than that until they have read more.
  const backToPlace = () => {
    const at = video.currentTime;
    if (wish > at + 0.05 && (isEarly && video.duration > wish || !playing && video.duration > at + 0.05)) goTo(wish, true);
  };
  for (const type of ['loadedmetadata', 'loadeddata', 'durationchange']) video.addEventListener(type, backToPlace);
  const seekTo = seconds => { setPlaying(false); goTo(clampN(seconds, 0, clip().duration || 0)); showTime(); };
  $('[data-seek]').addEventListener('input', e => { if (clip()) seekTo(Number(e.target.value) / 1000 * clip().duration); });
  const stepBy = seconds => { if (clip()) seekTo((video.currentTime || 0) + seconds); };
  $('[data-step-back]').addEventListener('click', () => stepBy(-1));
  $('[data-step-fwd]').addEventListener('click', () => stepBy(1));
  let pending = false; // after a change of the position, until the picture for it is on the screen
  const watchPictures = () => video.requestVideoFrameCallback?.((_, picture) => { shownAt = picture.mediaTime; pending = false; watchPictures(); });
  watchPictures();
  let unchanged = 0;
  video.addEventListener('seeking', () => { clearTimeout(unchanged); pending = true; });
  // Nothing is reported when the picture stays the same.
  video.addEventListener('seeked', () => { clearTimeout(unchanged); unchanged = setTimeout(() => { pending = false; }, 300); });
  const pictureThere = async () => { for (let waited = 0; pending && !video.error && waited < 3000; waited += 20) await new Promise(done => setTimeout(done, 20)); };
  // After a jump the browser shows the picture for the playhead. While it plays and after that, the two can be a little apart,
  // and then the time that the browser tells counts, except in Safari, where it is another one.
  let jumped = true;
  video.addEventListener('seeking', () => { jumped = true; });
  video.addEventListener('playing', () => { jumped = false; });
  // { times, shift, at }: when the pictures of a clip begin in its file, how much later in the browser, and the place of the
  // one on the screen in that list. null when the file does not say.
  const pictureNow = async c => {
    const list = await placedList(c.file);
    if (!list) return null;
    const { times, shift } = list, apart = video.currentTime - shownAt;
    const isTold = !isSafari && !jumped && !video.seeking && shownAt !== null && apart > -0.1 && apart < 0.5;
    // Before the first picture begins, browsers show it already.
    return { times, shift, at: Math.max(0, pictureAt(times, (isTold ? shownAt : video.currentTime) - shift)) };
  };
  // One press is one picture of the clip. Where the file does not say when the next one begins, that is found out by looking,
  // and the smallest distance is remembered for the file. Only Chromium tells the beginning of a picture after a jump.
  const gaps = new WeakMap();
  let stepping = Promise.resolve();
  const lookAt = async (at, most) => {
    const before = shownAt, event = new Promise(done => { video.addEventListener('seeked', done, { once: true }); setTimeout(done, 2000); });
    goTo(at);
    await event;
    // Nothing is reported when the picture stays the same.
    for (let waited = 0; shownAt === before && waited < most; waited += 10) await new Promise(done => setTimeout(done, 10));
  };
  // Returns when the next picture begins, or undefined.
  const findNext = async (c, from, current) => {
    const known = gaps.get(c.file), gap = known || 1 / 125, most = known ? 300 : 150;
    // A picture can stand for seconds, so every look goes three times as far as the one before.
    let old = from, next;
    for (let far = known ? gap * 1.5 : gap; next === undefined && old < c.duration && current(); far *= 3) {
      const at = Math.min(from + far, c.duration);
      await lookAt(at, most);
      if (shownAt > from) next = shownAt; else old = at;
    }
    // Between the last place with the old picture and this one there can be others.
    for (let middle = false; next - old > Math.min(gap * 1.6, 0.07) && current(); middle = !middle) {
      const at = middle ? (old + next) / 2 : next - 0.002;
      await lookAt(at, most);
      if (shownAt > from) next = Math.min(next, shownAt); else old = at;
    }
    if (next !== undefined && current()) gaps.set(c.file, Math.min(known || Infinity, next - from));
    return next;
  };
  const stepPicture = async by => {
    const c = clip();
    if (!c) return;
    const current = () => clip() === c && !playing && !video.error, now = await pictureNow(c);
    if (clip() !== c) return;
    // To the beginning of the picture, so that trims at the playhead begin and end with it.
    const show = seconds => { goTo(Math.min(c.duration, Math.ceil(seconds * 1000 - 0.001) / 1000)); showTime(); };
    if (now) {
      const { times, shift, at } = now;
      setPlaying(false);
      if (at + by >= times.length) show(c.duration); else if (at + by >= 0) show(times[at + by] + shift);
      return;
    }
    // A clip that has just been selected shows its picture in a moment.
    for (let waited = 0; shownAt === null && video.requestVideoFrameCallback && !video.error && waited < 1000; waited += 20) await new Promise(done => setTimeout(done, 20));
    if (shownAt === null || isFirefox || isSafari) { stepBy(by / RATE); return; }
    setPlaying(false);
    const from = shownAt;
    if (by > 0) {
      const next = await findNext(c, from, current);
      if (next !== undefined && current()) show(next);
    } else if (video.currentTime >= from) { // Not still before the first picture.
      await lookAt(Math.max(0, from - 0.002), 300);
      if (current() && shownAt !== from) show(shownAt);
    }
    showTime();
  };
  for (const [name, by] of [['back', -1], ['fwd', 1]]) $(`[data-frame-${name}]`).addEventListener('click', () => {
    const next = () => stepPicture(by);
    stepping = stepping.then(next, next);
  });

  // ---- Clips
  // Why a file could not be added. Only a file in which the engine finds a picture that it can decode is worth converting.
  const whyNot = async (file, problem, signal) => {
    if (await isGone(file)) return 'gone';
    if (!file.size) return 'empty';
    if (/no video track/.test(problem)) return 'noPicture';
    try {
      const [picture] = tracksOf(await engineTask([file], job => job.probe(), { signal, inPlace: true })).video;
      return !picture ? 'noPicture' : picture.codec_name === 'av1' ? 'av1' : 'failed';
    } catch (error) { if (loadProblem(error)) throw error; return 'unknown'; }
  };
  const addFiles = async (files, { signal }) => {
    const added = [], failed = [], empty = [], unknown = [], noPicture = [], notLoaded = [], gone = [], av1 = [];
    let missing = '';
    for (const [i, file] of files.entries()) {
      if (signal.aborted) return;
      say(files.length > 1 ? `Reading clip ${i + 1} of ${files.length}…` : `Reading ${file.name}…`);
      let entry = null, problem = '', part = '';
      try { entry = await readClip(file, signal); } catch (error) { problem = reasonOf(error); part = loadProblem(error); }
      if (signal.aborted) return;
      unread.splice(unread.indexOf(file), 1);
      if (part) { missing ||= part; notLoaded.push(file.name); continue; }
      if (!entry) {
        const kind = await whyNot(file, problem, signal).catch(error => { missing ||= loadProblem(error); return 'notLoaded'; });
        if (signal.aborted) return;
        ({ empty, unknown, noPicture, failed, notLoaded, gone, av1 })[kind].push(file.name);
        continue;
      }
      added.push(entry);
      clips.push(entry);
      // Files that were chosen together are one step.
      history.commit('Add clips', { merge: 'add ' + added[0].key });
      if (selected < 0) select(clips.length - 1); else refresh();
    }
    const isAv1 = c => av1Files.has(c.file), names = list => list.map(c => c.name), addedAv1 = names(added.filter(isAv1)), unseen = names(added.filter(c => c.hidden && !isAv1(c)));
    say([
      added.length && `Added ${added.length} clip${added.length === 1 ? '' : 's'} — timeline ${clock(timelineLength(clips))}.`,
      addedAv1.length && av1Note(addedAv1),
      av1.length && `Could not read ${nameList(av1)}. ${av1Note(av1)}`,
      notLoaded.length && `${nameList(notLoaded)} ${notLoaded.length === 1 ? 'was' : 'were'} not added. ${missing}`,
      gone.length && goneNote(nameList(gone), { many: gone.length > 1, again: 'Add' }),
      empty.length && `Could not read ${nameList(empty)}. ${empty.length === 1 ? 'The file is' : 'The files are'} empty.`,
      unknown.length && `Could not read ${nameList(unknown)}. ${unknown.length === 1 ? 'It is no video, or it is' : 'They are no videos, or they are'} damaged.`,
      failed.length && `Could not read ${nameList(failed)}. This browser cannot play ${failed.length === 1 ? 'it' : 'them'}. Convert ${failed.length === 1 ? 'it' : 'them'} with Video Converter first.`,
      unseen.length && `This browser cannot show the picture of ${nameList(unseen)}, but it is in the export.`,
      noPicture.length && `${nameList(noPicture)} ${noPicture.length === 1 ? 'has' : 'have'} no picture.`,
    ].filter(Boolean).join(' '));
    autosave.flush();
  };
  onFiles($('[data-add-clips]'), files => {
    const run = reading;
    unread.push(...files);
    const next = () => addFiles(files, run);
    turn = turn.then(next, next);
  });
  $('[data-clear-clips]').addEventListener('click', () => {
    if (!clips.length) { say('Timeline already empty.'); return; }
    clips = [];
    history.commit('Clear timeline');
    select(-1);
    say('Timeline cleared. Undo restores it.');
  });
  // The field shows the subtitles that are loaded, also after a reload or when another project is opened.
  const setSubtitles = file => {
    subFile = file;
    showFiles($('[data-sub-file]'), file ? [file] : []);
    askEncoding();
  };
  // The answer makes a copy of the file in UTF-8, which is stored with the project.
  const askEncoding = () => showEncodings($('[data-encodings]'), subFile ? [subFile] : [], async ([file]) => {
    const copy = await convertFile(file, chosenEncoding(file)).catch(() => null);
    if (file !== subFile) return;
    if (!copy) { say(goneNote('The subtitle file', { again: 'Choose' })); return; }
    setSubtitles(copy);
    history.commit('Subtitle encoding');
    await checkSubtitles(copy);
  });
  $('[data-sub-file]').addEventListener('change', async event => {
    [subFile = null] = takeFiles(event.target, { keep: true });
    const chosen = subFile;
    history.commit(chosen ? 'Load subtitles' : 'Clear subtitles');
    askEncoding();
    if (!chosen) { say('Subtitles cleared.'); return; }
    await checkSubtitles(chosen);
  });
  const checkSubtitles = async chosen => {
    const loaded = `Subtitles loaded: ${chosen.name}.${$('[data-burn-subs]').checked ? '' : ' Tick Burn subtitles to render them in.'}`;
    say(loaded);
    const { read, count, notes, problem } = await readSubtitleFile(chosen).catch(async error => ({ problem: loadProblem(error) || await isGone(chosen) && goneNote('The file', { again: 'Choose' }) }));
    if (problem && chosen === subFile) say(`${loaded} Its lines were not checked. ${problem}`);
    if (!read || chosen !== subFile) return;
    askEncoding();
    const note = encodingNote(read);
    if (!count) say(`No subtitle cues were found in ${chosen.name}. Choose an SRT, VTT or ASS file with cues and their times.`);
    else if (note || notes.length) say([loaded, ...notes, note && `${note} If letters are wrong, choose another encoding below the file.`].filter(Boolean).join(' '));
  };
  const readSubtitleFile = async file => {
    const { readSubtitles: cuesOf, subtitleNotes } = await import('./shared/subtitle-files.js');
    const read = await readSubtitles(file);
    return { read, count: cuesOf(read.text, file.name).cues.length, notes: subtitleNotes(read.text, file.name) };
  };
  const NO_SUBTITLES = 'Burn subtitles is on, but no subtitle file is loaded.';
  // For the message after an export: what it lacks although Burn subtitles is on.
  const subtitleNote = async (burn, file) => {
    const notes = !burn ? [] : file ? (await readSubtitleFile(file).catch(error => ({ notes: [loadProblem(error)].filter(Boolean) }))).notes : [NO_SUBTITLES];
    return notes.map(note => ' ' + note).join('');
  };
  $('[data-burn-subs]').addEventListener('change', event => { history.commit('Burn subtitles'); say(!event.target.checked ? 'Subtitle burn-in off.' : subFile ? 'Subtitles will burn in on export.' : NO_SUBTITLES); });
  const moveClipTo = (from, to) => {
    if (from === to || from < 0 || to < 0 || from >= clips.length || to >= clips.length) return;
    const shown = clip(), [entry] = clips.splice(from, 1);
    clips.splice(to, 0, entry);
    selected = clips.indexOf(shown);
    history.commit('Reorder clip');
    refresh();
    say(`Moved clip to position ${to + 1}.`);
  };
  const moveClip = dir => moveClipTo(selected, selected + dir);
  $('[data-clip-left]').addEventListener('click', () => moveClip(-1));
  $('[data-clip-right]').addEventListener('click', () => moveClip(1));
  const duplicateClip = () => {
    const c = clip();
    if (!c) return;
    clips.splice(selected + 1, 0, { ...copyOf(c), key: ++lastKey, name: c.name.replace(/\.[^.]+$/, '') + ' copy' + (c.file.name.match(/\.[^.]+$/)?.[0] || '') });
    history.commit('Duplicate clip');
    select(selected + 1);
    say('Clip duplicated at position ' + (selected + 1) + '.');
  };
  $('[data-clip-dup]').addEventListener('click', duplicateClip);
  const deleteClip = () => {
    if (selected < 0) return;
    clips.splice(selected, 1);
    history.commit('Remove clip');
    select(Math.min(selected, clips.length - 1));
    say('Clip removed. Undo restores it.');
  };
  $('[data-clip-del]').addEventListener('click', deleteClip);
  // Selected text that is dragged is a text node.
  const cardOf = ({ target }) => (target.closest ? target : target.parentElement)?.closest('[data-clip]');
  timeline.addEventListener('click', event => { const card = cardOf(event); if (card) select(Number(card.dataset.clip)); });
  timeline.addEventListener('keydown', event => {
    if (!cardOf(event) || event.ctrlKey || event.metaKey || event.altKey) return;
    const at = Number(cardOf(event).dataset.clip), last = clips.length - 1;
    const to = { ArrowLeft: at - 1, ArrowUp: at - 1, ArrowRight: at + 1, ArrowDown: at + 1, Home: 0, End: last }[event.key];
    if (to !== undefined) { if (event.shiftKey) moveClipTo(at, clampN(to, 0, last)); else select(clampN(to, 0, last)); }
    else if (event.key === 'Enter') select(at);
    else if (event.key === ' ') { if (!event.repeat) togglePlaying(); }
    else if (event.key === 'Delete' || event.key === 'Backspace') deleteClip();
    else return;
    event.preventDefault();
  });
  timeline.addEventListener('dragstart', event => {
    const card = cardOf(event);
    if (!card) return;
    setPlaying(false);
    dragged = clips[card.dataset.clip].key;
    // Not as text: dropped on the address field, that would go to a search engine.
    event.dataTransfer.setData('application/x-localkit-clip', card.dataset.clip);
    event.dataTransfer.effectAllowed = 'move';
  });
  timeline.addEventListener('dragend', () => { dragged = null; });
  // Files dragged in from outside go to the app, which opens them.
  timeline.addEventListener('dragover', event => { if (dragged !== null && cardOf(event)) { event.preventDefault(); cardOf(event).classList.add('is-drop'); } });
  timeline.addEventListener('dragleave', event => cardOf(event)?.classList.remove('is-drop'));
  timeline.addEventListener('drop', event => {
    const card = cardOf(event), from = dragged;
    if (from === null || !card) return;
    event.preventDefault();
    card.classList.remove('is-drop');
    dragged = null;
    moveClipTo(clips.findIndex(c => c.key === from), Number(card.dataset.clip));
  });

  // ---- The panel of the selected clip
  const read = (name, otherwise) => { const { value } = $(`[data-${name}]`); return value.trim() && Number.isFinite(Number(value)) ? Number(value) : otherwise; };
  const setStart = (c, seconds) => { c.trimStart = milliseconds(clampN(seconds, 0, Math.max(0, endOf(c) - 0.1))); };
  const setEnd = (c, seconds) => { c.trimEnd = Math.min(c.duration, milliseconds(clampN(seconds, startOf(c) + 0.1, c.duration))); };
  const onChange = (name, label, change) => $(`[data-${name}]`).addEventListener('change', () => edit(label, change));
  onChange('trim-start', 'Trim start', c => { setStart(c, read('trim-start', c.trimStart)); if (!playing) goTo(c.trimStart); });
  onChange('trim-end', 'Trim end', c => setEnd(c, read('trim-end', endOf(c))));
  // The playhead in whole milliseconds, so that a clip that starts there begins with the picture on the screen: rounded down,
  // but not to a place before the beginning of that picture.
  const startHere = async c => {
    const at = playhead(), told = shownAt ?? 0, below = Math.floor(at * 1000 + 0.01) / 1000, now = await pictureNow(c);
    const begin = now ? now.times[now.at] + now.shift : Math.min(told, at);
    // The first picture is on the screen before it begins, and while the clip plays, the picture may be a later one by now.
    if (below >= begin || begin - at > 0.1 || now?.at === 0 && at < begin) return below;
    return Math.ceil(begin * 1000 - 0.001) / 1000;
  };
  $('[data-trim-set-start]').addEventListener('click', async () => {
    const c = clip();
    if (!c) return;
    const start = await startHere(c);
    if (clip()?.key !== c.key) return;
    edit('Trim start at playhead', c => {
      setStart(c, start);
      // Not for less than a millisecond back, because Safari would then show the next picture.
      const ahead = playhead() - c.trimStart;
      if (!playing && (ahead < 0 || ahead > 0.001)) goTo(c.trimStart);
      say('Trim start set at ' + clock(c.trimStart) + '.');
    });
  });
  $('[data-trim-set-end]').addEventListener('click', () => edit('Trim end at playhead', c => { setEnd(c, playhead()); say('Trim end set at ' + clock(c.trimEnd) + '.'); }));
  onChange('speed', 'Change speed', c => { c.speed = clampN(read('speed', c.speed), 0.1, 4); });
  onChange('volume', 'Change volume', c => { c.volume = clampN(read('volume', c.volume * 100), 0, 400) / 100; });
  onChange('fade-in', 'Audio fade in', c => { c.fadeIn = Math.max(0, read('fade-in', c.fadeIn)); });
  onChange('fade-out', 'Audio fade out', c => { c.fadeOut = Math.max(0, read('fade-out', c.fadeOut)); });
  onChange('mute', 'Mute clip', c => { c.mute = $('[data-mute]').checked; });
  // While the user types, the playback must not go on to another clip, and nothing else writes into the field.
  host.querySelectorAll('[data-opt-video]').forEach(panel => {
    panel.addEventListener('input', event => { typing = event.target; setPlaying(false); });
    for (const name of ['change', 'focusout']) panel.addEventListener(name, () => { typing = null; }, true);
  });
  const rotateBy = deg => edit('Rotate clip', c => { c.rot = (c.rot + deg + 360) % 360; c.cropAspect = c.cropAspect.split(':').reverse().join(':'); say('Rotation ' + c.rot + '°.'); });
  host.querySelectorAll('[data-rot]').forEach(btn => btn.addEventListener('click', () => rotateBy(Number(btn.dataset.rot))));
  // Flips what is on the screen. They come before the rotation, so a clip lying on its side needs the other one.
  const flipBy = dir => edit('Flip clip', c => {
    const key = (dir === 'h') === (c.rot % 180 === 0) ? 'flipH' : 'flipV';
    c[key] = !c[key];
    say(dir === 'h' ? 'Flipped left to right.' : 'Flipped top to bottom.');
  });
  host.querySelectorAll('[data-flip]').forEach(btn => btn.addEventListener('click', () => flipBy(btn.dataset.flip)));
  const setVideoTool = next => {
    videoTool = next;
    host.querySelectorAll('[data-video-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.videoTool === next)));
    host.querySelectorAll('[data-opt-video]').forEach(el => { el.hidden = el.dataset.optVideo !== next; });
    wrap.style.cursor = next === 'hand' ? 'grab' : next === 'crop' ? 'crosshair' : '';
    showPreview();
  };
  // The same for the user, who then sees the settings of the tool, also on a phone, where they stand far below the button.
  // Hand has none: it is used on the preview.
  const openVideoTool = next => {
    setVideoTool(next);
    if (next === 'hand') return;
    const options = $(`[data-opt-video="${next}"]`), { top, height } = options.getBoundingClientRect();
    if (top >= (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0) - 1 && top + Math.min(height, 160) <= innerHeight) return;
    options.closest('.editor-group').scrollIntoView({ block: 'start' });
    // The next Tab goes to the first of them.
    options.tabIndex = -1;
    options.setAttribute('role', 'group');
    options.setAttribute('aria-label', $(`[data-video-tool="${next}"]`).textContent);
    options.focus({ preventScroll: true });
  };
  host.querySelectorAll('[data-video-tool]').forEach(btn => btn.addEventListener('click', () => openVideoTool(btn.dataset.videoTool)));
  $('[data-preview-zoom]').addEventListener('change', showPreview);
  for (const [name, label] of [['resolution', 'Change resolution'], ['format', 'Change format'], ['fps', 'Change frame rate'], ['crf', 'Change quality'], ['exportName', 'Change export filename']]) $(FIELDS[name]).addEventListener('change', () => { history.commit(label); refresh(); });
  const armCrop = on => { cropArmed = on; $('[data-crop-mode]').setAttribute('aria-pressed', String(on)); };
  $('[data-crop-mode]').addEventListener('click', () => {
    armCrop(!cropArmed);
    say(cropArmed ? 'Crop drag armed: drag a rectangle on the preview.' : 'Crop drag off.');
  });
  $('[data-clear-crop]').addEventListener('click', () => edit('Clear crop', c => { c.crop = null; c.cropAspect = ''; }));
  // The aspect that was chosen for the clip as width through height in shares of the picture on the screen, or 0.
  const cropRatio = c => {
    const [w, h] = c.cropAspect.split(':').map(Number), size = shownSize(c, { cropped: false });
    return h ? w / h * size.h / size.w : 0;
  };
  const setCrop = (c, { x, y, w, h }) => {
    c.crop = w > 0.9995 && h > 0.9995 ? null : areaInFile(c, { x: clampN(x, 0, 1 - w), y: clampN(y, 0, 1 - h), w, h });
    say(c.crop ? 'Crop set. Clear crop removes it.' : 'No crop: this is the whole picture.');
  };
  const cropNow = c => c.crop ? areaOnScreen(c, c.crop) : WHOLE;
  // An aspect gives the largest area with it, around the middle of the crop that there was.
  $('[data-crop-aspect]').addEventListener('change', ({ target }) => edit('Crop clip', c => {
    c.cropAspect = target.value;
    if (!c.cropAspect) return;
    const ratio = cropRatio(c), old = cropNow(c), w = Math.min(1, ratio), h = w / ratio;
    setCrop(c, { x: old.x + (old.w - w) / 2, y: old.y + (old.h - h) / 2, w, h });
  }));
  for (const side of ['x', 'y', 'w', 'h']) onChange('crop-' + side, 'Crop clip', c => {
    const area = { ...cropNow(c) }, ratio = cropRatio(c);
    area[side] = clampN(read('crop-' + side, area[side] * 100) / 100, side === 'w' || side === 'h' ? 0.02 : 0, side === 'w' || side === 'h' ? 1 : 0.98);
    if (side === 'x') area.w = Math.min(area.w, 1 - area.x);
    if (side === 'y') area.h = Math.min(area.h, 1 - area.y);
    if (ratio && side !== 'h') { area.h = Math.min(1, area.w / ratio); area.w = area.h * ratio; }
    if (ratio && side === 'h') { area.w = Math.min(1, area.h * ratio); area.h = area.w / ratio; }
    setCrop(c, area);
  });
  for (const side of ['x', 'y']) onChange('text-' + side, 'Move text', c => { if (c.text) c.text[side] = clampN(read('text-' + side, c.text[side] * 100), 0, 100) / 100; });
  $('[data-place-text]').addEventListener('click', e => {
    placingText = !placingText;
    e.currentTarget.setAttribute('aria-pressed', String(placingText));
    say(placingText ? 'Text placement on: drag on the preview to place the overlay text.' : 'Text placement off.');
  });
  $('[data-clear-text]').addEventListener('click', () => edit('Clear text', c => { c.text = null; }));
  // The text follows while the user types, and is one step for Undo when that is done.
  const readText = c => { c.text = { ...NEW_TEXT, ...c.text, str: $('[data-overlay-text]').value.trim(), size: clampN(read('overlay-size', c.text?.size || NEW_TEXT.size), 1, 1000), color: $('[data-overlay-color]').value }; };
  for (const [name, label] of [['text', 'Overlay text'], ['size', 'Text size'], ['color', 'Text color']]) {
    const field = $(`[data-overlay-${name}]`);
    field.addEventListener('input', () => { const c = clip(); if (c && (c.text || name === 'text')) { readText(c); showPreview(); } });
    field.addEventListener('change', () => {
      if (name !== 'text' && !clip()?.text) return;
      edit(label, c => { readText(c); if (!c.text.str) c.text = null; });
    });
  }

  // ---- Dragging on the preview. Positions are shares of the stage.
  const positionOf = event => {
    const rect = stage.getBoundingClientRect();
    return { x: clampN((event.clientX - rect.left) / rect.width, 0, 1), y: clampN((event.clientY - rect.top) / rect.height, 0, 1) };
  };
  // The area between two corners, with the chosen aspect as it appears on the screen.
  const cropArea = (from, to) => {
    const ratio = cropRatio(clip());
    let w = Math.abs(to.x - from.x), h = Math.abs(to.y - from.y);
    if (ratio) {
      w = Math.min(w, h * ratio);
      h = w / ratio;
    }
    return { x: to.x >= from.x ? from.x : from.x - w, y: to.y >= from.y ? from.y : from.y - h, w, h };
  };
  wrap.addEventListener('pointerdown', event => {
    const c = clip();
    if (!c || event.button > 0) return;
    const at = positionOf(event);
    if (videoTool === 'hand') drag = { kind: 'pan', x: event.clientX, y: event.clientY, left: wrap.scrollLeft, top: wrap.scrollTop };
    else if (videoTool === 'crop' && (cropArmed || event.pointerType === 'mouse')) {
      armCrop(true);
      drag = { kind: 'crop', from: at, before: c.crop, clip: c };
    } else if (videoTool === 'text' && placingText) {
      if (!$('[data-overlay-text]').value.trim()) { say('Type overlay text first.'); return; }
      readText(c);
      Object.assign(c.text, at);
      drag = { kind: 'text', label: 'Place text', x: 0, y: 0, clip: c };
      showPreview();
    } else if (c.text && event.target.closest('[data-text-marker]')) drag = { kind: 'text', label: 'Move text', x: at.x - c.text.x, y: at.y - c.text.y, clip: c };
    if (drag) try { wrap.setPointerCapture(event.pointerId); } catch { /* synthetic */ }
  });
  wrap.addEventListener('pointermove', event => {
    if (!drag) return;
    if (drag.kind === 'pan') {
      wrap.scrollLeft = drag.left - (event.clientX - drag.x);
      wrap.scrollTop = drag.top - (event.clientY - drag.y);
      return;
    }
    // Undo or the playback has put another clip in its place.
    if (clip() !== drag.clip) { drag = null; return; }
    const at = positionOf(event);
    if (drag.kind === 'crop') drag.clip.crop = areaInFile(drag.clip, cropArea(drag.from, at));
    else Object.assign(drag.clip.text, { x: clampN(at.x - drag.x, 0, 1), y: clampN(at.y - drag.y, 0, 1) });
    showPreview();
  });
  const endDrag = () => {
    const { kind, clip: c, label, before } = drag || {};
    drag = null;
    if (!c || c !== clip()) return;
    // A click without a movement keeps the crop there was.
    if (kind === 'crop' && c.crop && (c.crop.w < 0.02 || c.crop.h < 0.02)) c.crop = before;
    if (history.commit(label || 'Crop clip') && kind === 'crop') say('Crop set. Clear crop removes it.');
    refresh();
  };
  wrap.addEventListener('pointerup', endDrag);
  wrap.addEventListener('pointercancel', endDrag);

  // ---- Export
  const exportStop = $('[data-export-stop]');
  const exportStatus = text => { $('[data-export-status]').textContent = oneStop(text); };
  // The line in the export settings is seen only while that dialog is open.
  const report = text => { exportStatus(text); say(text); };
  const setExportProgress = text => {
    const bar = $('[data-export-progress]');
    const m = String(text || '').match(/(?<!\d)(\d+(?:\.\d+)?)\s*%/);
    if (m) { bar.hidden = false; bar.value = Math.round(Number(m[1])); }
  };
  // A new project does not show the download of the one before.
  const forgetDownload = () => {
    offer.clear();
    $('[data-export-progress]').hidden = true;
    exportStatus('Exports render on this device with ffmpeg.');
  };
  const exportBaseName = () => (($('[data-export-name]').value.trim() || 'video-studio').replace(/\.(mp4|webm|mkv|gif|mp3)$/i, '').trim() || 'video-studio');
  // Why a job failed. When one of its files is gone, that is the reason, whatever the error says.
  const reason = async (error, list, subtitles) => {
    const gone = [];
    for (const file of new Set(list.map(c => c.file))) if (await isGone(file)) gone.push(file.name);
    const notes = [gone.length && goneNote(nameList(gone), { many: gone.length > 1, again: 'Add' }), await isGone(subtitles) && goneNote(subtitles.name, { again: 'Choose' })];
    return notes.filter(Boolean).join(' ') || reasonOf(error).slice(0, 300);
  };
  // One job runs at a time, and a new one ends the one before.
  let exporting = false; // whether that job is an export, not a saved frame
  const startJob = kind => {
    controller.abort();
    exporting = kind === 'export';
    exportStop.hidden = false;
    return controller = new AbortController();
  };
  const endJob = run => {
    if (run !== controller) return;
    if (document.activeElement === exportStop) $('[data-export]').focus({ preventScroll: true });
    exportStop.hidden = true;
    exporting = false;
  };
  // Loads the clips into the engine, every file once, and calls work(job, parts) with what timelineGraph() needs.
  const withEngine = async (list, frame, work, { picture = true, ...options }) => {
    const files = [...new Set(list.map(c => c.file))], letters = [];
    const texts = await Promise.all(list.map(async (c, i) => {
      if (!picture || !c.text?.str) return null;
      const { canvas, area } = drawText(c.text, frame);
      return { x: area.x, y: area.y, file: new File([await imageBlob(canvas)], `text${i}.png`) };
    }));
    for (const text of texts) if (text) { text.at = files.length + letters.length; letters.push(text.file); }
    return engineTask([...files, ...letters], async job => {
      const parts = [];
      for (const [i, c] of list.entries()) {
        const name = job.names[files.indexOf(c.file)], text = texts[i], info = await job.probe(name);
        parts.push({ clip: c, name, info, lead: engineLead(info, !c.hidden ? await firstPicture(c.file) : undefined), text: text && { name: job.names[text.at], x: text.x, y: text.y } });
      }
      return work(job, parts);
    }, options);
  };
  // Where picture and sound of a file end, in seconds from its start, or 0. contentEnd() gives the place where the last part of
  // them is stored, but a picture can stand for seconds after that.
  const lastEnd = async ({ ffmpeg, probe, contentEnd, signal }, name) => {
    const info = await probe(name), begin = Number(info.format.start_time) || 0, { video: pictures, audio } = tracksOf(info);
    let end = await contentEnd(name);
    if (!end) return 0;
    await ffmpeg.ffprobe(['-v', 'error', '-read_intervals', `${begin + Math.max(0, end - 1)}%`, '-show_entries', 'packet=stream_index,pts_time,duration_time', '-of', 'json', name, '-o', 'ends.json'], -1, { signal });
    const { packets = [] } = JSON.parse(await ffmpeg.readFile('ends.json', 'utf8', { signal }));
    for (const { index } of [...pictures, ...audio]) {
      const [last, before] = packets.filter(packet => packet.stream_index === index && packet.pts_time > -Infinity).sort((a, b) => b.pts_time - a.pts_time);
      if (last) end = Math.max(end, last.pts_time - begin + (Number(last.duration_time) || last.pts_time - (before || last).pts_time));
    }
    return end;
  };
  // A sentence for every file whose picture and sound end before its clip does. The export shows the last picture until then.
  const cutOff = async (job, parts, rest) => {
    const notes = new Set(), ends = new Map();
    for (const { clip: c, name, info, lead } of parts) {
      if (!ends.has(name)) ends.set(name, await job.contentEnd(name));
      const isShort = () => ends.get(name) > 0 && ends.get(name) - lead < endOf(c) - 0.5;
      if (!isShort()) continue;
      ends.set(name, await lastEnd(job, name).catch(error => { if (job.signal?.aborted) throw error; return ends.get(name); }));
      if (!isShort()) continue;
      // Subtitles can be longer than picture and sound, and then nothing is missing.
      const end = ends.get(name), at = clock(end - lead, true), list = await listOf(c.file), isWhole = !list?.isCut && statedLength(info) <= end + 0.5;
      notes.add(isWhole ? ` The ${contentOf(c)} at ${at}, so the rest of the clip is ${rest}.` : ` "${c.name}" ends at ${at}, although it states ${clock(c.duration)}, so the rest of the clip is ${rest}. ${MAYBE_DAMAGED}`);
    }
    return [...notes].join('');
  };
  // Shows the link to a finished file. When something was changed since it was begun, the file is saved at once, because the
  // work of minutes should not be lost. Returns whether nothing was changed.
  const offerFile = (blob, name, since) => {
    const isCurrent = since === offer.changes;
    offer.show(blob, name, { save: !isCurrent, since });
    return isCurrent;
  };
  for (const name of ['resolution', 'format', 'fps', 'crf', 'export-name', 'burn-subs', 'sub-file']) $(`[data-${name}]`).addEventListener('input', offer.clear);
  const GIF_MOST = 50; // Pictures per second. Browsers show a GIF with more of them much too slowly.
  const FORMATS = { mp4: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', gif: 'image/gif', mp3: 'audio/mpeg' };
  const runExport = async ({ audioOnly = false } = {}) => {
    if (!clips.length) { say('Add clips first.'); return; }
    // Everything as it is now. Changes to the timeline while the export runs do not reach it.
    const list = clips.map(copyOf), frame = frameNow(), fps = $('[data-fps]').value;
    const format = audioOnly ? 'mp3' : $('[data-format]').value, name = exportBaseName() + '.' + format;
    const since = offer.changes, crf = clampN(read('crf', 23), 0, 51), burn = !audioOnly && $('[data-burn-subs]').checked, subtitles = burn ? subFile : null;
    report('Rendering with ffmpeg…');
    const isTooFast = format === 'gif' && Number(fps) > GIF_MOST;
    let damaged = '', rate = RATE;
    $('[data-export-progress]').hidden = false;
    $('[data-export-progress]').value = 0;
    const run = startJob('export');
    try {
      const result = await withEngine(list, frame, async (job, parts) => {
        if (!audioOnly) rate = fps === 'auto' ? exportRate(parts, { gif: format === 'gif' }) : isTooFast ? GIF_MOST : Number(fps);
        const seconds = timelineLength(list, rate);
        damaged = await cutOff(job, parts, audioOnly ? 'silent' : 'a still picture without sound');
        const { inputs, filters, colors } = timelineGraph(parts, frame, { picture: !audioOnly, sound: format !== 'gif', rate, format });
        const out = 'video-studio-out.' + format;
        let shown = 'picture';
        if (subtitles) {
          filters.push(`[picture]${await burnSubtitles(job, subtitles, { width: frame.w, height: frame.h, colors })}[titled]`);
          shown = 'titled';
        }
        if (format === 'gif') {
          filters.push(`[${shown}]${pictureColors(trackIn(colors))}[colored]`);
          shown = 'colored';
        }
        const render = (more, last, ...args) => job.exec([...inputs, ...more, '-filter_complex', [...filters, ...last].join(';'), ...args], { seconds });
        if (format === 'gif') {
          // First the colors, then the pictures. In one go all pictures would wait in memory for the colors.
          job.progress('Choosing the colors…');
          await render([], [`[${shown}]palettegen[colors]`], '-map', '[colors]', 'colors.png');
          await render(['-i', 'colors.png'], [`[${shown}][${inputs.filter(arg => arg === '-i').length}:v]paletteuse=dither=bayer:bayer_scale=3[gif]`], '-map', '[gif]', out);
        } else if (audioOnly) await render([], [], '-map', '[sound]', '-c:a', 'libmp3lame', '-b:a', '192k', out);
        else if (format === 'webm') await render([], [], '-map', `[${shown}]`, '-map', '[sound]', ...pictureArgs('WebM', crf), ...audioArgs('WebM'), out);
        // H.264 below 1 is a lossless kind that phones and many players cannot show. This is the best one that they can.
        else await render([], [], '-map', `[${shown}]`, '-map', '[sound]', ...pictureArgs('MP4', Math.max(1, crf)), ...(crf < 1 ? ['-qmax', '1'] : []), '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out);
        const data = await job.result(out, { video: !audioOnly, audio: audioOnly });
        // The engine can stop at a damaged place in a clip and still report success.
        const made = storedDuration(await job.probe(out));
        if (made < seconds * 0.95 - 0.2) throw new Error(`The media engine stopped after ${clock(made)} of ${clock(seconds)}. One of the clips may be damaged.`);
        return new Blob([data], { type: FORMATS[format] });
      }, { picture: !audioOnly, signal: run.signal, progress: text => { report(text); setExportProgress(text); } });
      $('[data-export-progress]').value = 100;
      const isCurrent = offerFile(result, name, since);
      const note = (isTooFast ? ` Browsers show a GIF with more than ${GIF_MOST} pictures per second too slowly, so this one has ${GIF_MOST}.` : '') + damaged + await subtitleNote(burn, subtitles);
      exportStatus(`Exported ${name} (${(result.size / 1024).toFixed(0)} KB${audioOnly ? '' : `, ${tenth(rate)} pictures per second`}).${note}`);
      say((isCurrent ? 'Export ready: ' + name : `Downloaded ${name}. It is the ${audioOnly ? 'sound' : 'video'} from before your last changes`) + (note || !isCurrent ? '.' : '') + note);
    } catch (error) {
      if (run !== controller) return;
      const message = error.name === 'AbortError' ? 'Export stopped.' : 'Export failed: ' + await reason(error, list, subtitles);
      if (run !== controller) return;
      $('[data-export-progress]').hidden = true;
      report(message);
    } finally { endJob(run); }
  };
  exportStop.addEventListener('click', () => controller.abort());
  const doExport = () => runExport();
  $('[data-export]').addEventListener('click', doExport);
  $('[data-export2]').addEventListener('click', doExport);
  $('[data-export-audio]').addEventListener('click', () => runExport({ audioOnly: true }));
  // The picture at the playhead as the export shows it.
  $('[data-export-frame]').addEventListener('click', async () => {
    const c = clip();
    if (!c) { say('Select a clip first.'); return; }
    await pictureThere();
    const now = await pictureNow(c);
    if (clip()?.key !== c.key) return;
    const interrupted = exporting ? ' The export was stopped.' : '', since = offer.changes;
    const at = video.currentTime || 0, frame = frameNow(), burn = $('[data-burn-subs]').checked && at >= startOf(c) && at <= endOf(c), subtitles = burn ? subFile : null;
    const passed = timelineLength(clips.slice(0, selected)) + (at - startOf(c)) / c.speed;
    // The picture on the screen, from just after its beginning on, so that its time may be rounded.
    const from = now ? now.times[now.at] + now.shift + 0.001 : shownAt === null ? at : shownAt + 0.001, moment = { ...copyOf(c), trimStart: from, trimEnd: from + 0.1, speed: 1 };
    report('Grabbing frame…');
    const run = startJob();
    try {
      const blob = await withEngine([moment], frame, async (job, parts) => {
        const { inputs, filters, colors } = timelineGraph(parts, frame, { sound: false });
        let shown = 'picture';
        if (subtitles) {
          filters.push(`[picture]setpts=PTS+${passed.toFixed(3)}/TB,${await burnSubtitles(job, subtitles, { width: frame.w, height: frame.h, colors })}[titled]`);
          shown = 'titled';
        }
        filters.push(`[${shown}]${pictureColors(trackIn(colors))}[colored]`);
        await job.exec([...inputs, '-filter_complex', filters.join(';'), '-map', '[colored]', '-frames:v', '1', 'frame.png']);
        const data = await job.ffmpeg.readFile('frame.png');
        return new Blob([data], { type: 'image/png' });
      }, { signal: run.signal, progress: report });
      const isCurrent = offerFile(blob, 'frame.png', since), time = clock(at, true);
      report((isCurrent ? `Frame saved at ${time}.` : `Downloaded frame.png. It is the picture at ${time} from before your last changes.`) + await subtitleNote(burn, subtitles) + interrupted);
    } catch (error) {
      if (run !== controller) return;
      const message = error.name === 'AbortError' ? 'Frame grab stopped.' : 'Frame grab failed: ' + await reason(error, [c], subtitles);
      if (run === controller) report(message + interrupted);
    } finally {
      if (run === controller) $('[data-export-progress]').hidden = true;
      endJob(run);
    }
  });

  // ---- New project
  const PRESETS = [['Landscape 16:9', 16, 9, '1080'], ['Portrait 9:16', 9, 16, '1080'], ['Square 1:1', 1, 1, '1080'], ['Classic 4:3', 4, 3, '1080'], ['Wide 21:9', 21, 9, '1080'], ['Match first clip', 16, 9, 'orig']];
  const dialog = $('[data-create-dialog]');
  let matchFirst = false; // the preset that also takes the shape of the first clip
  const renderPresets = () => {
    const grid = $('[data-create-presets]');
    const aw = Number($('[data-create-aw]').value) || 16;
    const ah = Number($('[data-create-ah]').value) || 9;
    const res = $('[data-create-res]').value;
    showPresets(grid, PRESETS.map(([name, w, h, r]) => {
      const glyph = w === h ? '◼' : w > h ? '▭' : '▯';
      const active = r === 'orig' ? matchFirst : !matchFirst && aw === w && ah === h && res === r;
      return `<button type="button" class="create-preset ${active ? 'is-active' : ''}" data-project-preset="${w}x${h}:${r}"><span class="preset-glyph">${glyph}</span><strong>${name}</strong><small>${r === 'orig' ? 'Same shape and height' : `${w}:${h} · ${r}p`}</small></button>`;
    }).join(''));
    grid.querySelectorAll('[data-project-preset]').forEach(btn => btn.addEventListener('click', () => {
      const [dims, r] = btn.dataset.projectPreset.split(':');
      const [w, h] = dims.split('x').map(Number);
      $('[data-create-aw]').value = String(w);
      $('[data-create-ah]').value = String(h);
      $('[data-create-res]').value = r;
      matchFirst = r === 'orig';
      renderPresets(); updateCreateSummary();
    }));
  };
  const readShape = () => ['aw', 'ah'].map(side => clampN(Math.round(read('create-' + side, side === 'aw' ? 16 : 9)), 1, 32));
  const updateCreateSummary = () => {
    const [aw, ah] = readShape(), res = $('[data-create-res]').value, size = frameSize([], { aspect: aw / ah, height: res });
    $('[data-create-summary]').textContent = matchFirst ? 'Same shape and height as the first clip' : res === 'orig' ? `Match first clip height · aspect ${aw}:${ah}` : `${aw}:${ah} at ${res}p (${size.w} × ${size.h})`;
  };
  const createDialog = makeDialog(dialog, { closer: '[data-create-close]', first: '[data-create-name]', submit: '[data-create-go]' });
  const openCreateDialog = () => { renderPresets(); updateCreateSummary(); createDialog.open(); };
  const closeCreateDialog = createDialog.close;
  $('[data-create-open]').addEventListener('click', openCreateDialog);
  host.querySelectorAll('[data-create-tab]').forEach(btn => btn.addEventListener('click', () => {
    host.querySelectorAll('[data-create-tab]').forEach(b => b.setAttribute('aria-selected', String(b === btn)));
    $('[data-create-presets]').style.display = btn.dataset.createTab === 'custom' ? 'none' : '';
  }));
  $('[data-create-aw]').addEventListener('input', () => { matchFirst = false; renderPresets(); updateCreateSummary(); });
  $('[data-create-ah]').addEventListener('input', () => { matchFirst = false; renderPresets(); updateCreateSummary(); });
  $('[data-create-res]').addEventListener('change', () => { matchFirst = false; renderPresets(); updateCreateSummary(); });
  $('[data-create-go]').addEventListener('click', () => {
    const [aw, ah] = readShape(), res = $('[data-create-res]').value;
    const name = $('[data-create-name]').value.trim() || 'Untitled video';
    autosave.startNew();
    const unreadNote = stopReading();
    project = { name, aspect: matchFirst ? null : aw / ah, shape: `${aw}:${ah}` };
    writeFields({ ...NEW_FIELDS, resolution: res, exportName: slug(name, { max: 80, fallback: 'video-studio' }) });
    $('[data-create-name]').value = 'Untitled video';
    forgetDownload();
    clips = [];
    setSubtitles(null);
    select(-1);
    history.reset();
    $('[data-project-info]').textContent += ' Add clips to begin.';
    closeCreateDialog();
    say(`Created project "${name}". Add clips to the timeline.${unreadNote}`);
  });
  $('[data-create-open-clips]').addEventListener('click', () => { closeCreateDialog(); $('[data-add-clips]')?.click(); });
  const shortcuts = bindShortcuts(host, [
    { keys: 'Space', label: 'Play or pause', hold: false, run: togglePlaying },
    { keys: 'Left', label: 'Back 1 second', run: () => stepBy(-1) },
    { keys: 'Right', label: 'Forward 1 second', run: () => stepBy(1) },
    { keys: 'V', label: 'Select', run: () => openVideoTool('select') },
    { keys: 'H', label: 'Hand', run: () => openVideoTool('hand') },
    { keys: 'C', label: 'Crop', run: () => openVideoTool('crop') },
    { keys: 'T', label: 'Text', run: () => openVideoTool('text') },
    { keys: ['Left', 'Right'], label: 'Select another clip, on a card of the timeline' },
    { keys: ['Shift+Left', 'Shift+Right'], label: 'Move the clip, on a card of the timeline' },
    { keys: 'Delete', label: 'Remove the clip, on a card of the timeline' },
    // The fields of a new project are no part of what can be undone.
    ...undoKeys(undo, redo, { inFields: field => !dialog.contains(field) }),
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
    else if (act.startsWith('tool:')) openVideoTool(act.slice(5));
    else if (act.startsWith('pv:')) {
      const v = act.slice(3);
      $('[data-preview-zoom]').value = v;
      $('[data-preview-zoom]').dispatchEvent(new Event('change', { bubbles: true }));
    }
    else if (act === 'subs') $('[data-sub-file]')?.click();
    else if (act === 'burn-subs') $('[data-burn-subs]').click();
    else if (act === 'shortcuts') say(shortcuts.text());
    else if (act === 'about') say('Video Studio: timeline editing with trim, crop, text overlays, subtitles, and ffmpeg export, entirely in your browser. Files never leave this device.');
  };
  bindMenus($('[data-menubar]'), runMenuAction);
  history.reset();
  setVideoTool('select');
  select(-1);
  return Object.assign(() => {
    autosave.close();
    reading.abort();
    shortcuts.dispose();
    controller.abort();
    setPlaying(false);
    boost?.context?.close();
    video.removeAttribute('src');
    video.load();
    links.clear();
  }, { restored: autosave.restore() });
}
