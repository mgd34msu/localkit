import { canvasOf, imageBlob } from './tools/images.js';
import { canvasWorks, drawFiltered, drawSmooth } from './shared/canvas.js';
import { chapterArgs, chaptersOf, coverArgs, engineTask, evenSizeOf, needTrack, openChapters, playableDuration, tracksOf, videoArgs, wavCodec } from './shared/media.js';
import { gifColors, hasClearPixels, isGif, LONGEST_DELAY, MOST_REPEATS, readGif, SHORTEST_DELAY, shownDelay, solidOnWhite } from './shared/gif.js';
import { breather } from './shared/pdf-text.js';
import { download, localDate, localDateTime } from './tools/schema.js';
import { changeStored, currentProfile, followStored, isImported, isStored, load, save, saveProblem, storedText, encryptText, decryptText, unstored, watchStored } from './storage.js';
import { questionBox, readLast, watchLast, watchOlderTabs, writeLast } from './older-tabs.js';
import { canvasFile, makeAutosaver, prepareAutosave, saveSoon, stopAutosave } from './autosave.js';
import { icon } from './icons.js';
import { characters, countCharacters, countWords, fileName } from './shared/words.js';
import { loadProblem, showLoading, showLoadProblem, workerProblem } from './shared/loading.js';
import { mergeText } from './shared/merge-text.js';
import { afterOlderTab, afterOwnChange, boardParts, dayParts, emptyNote, lineParts, listParts, withoutBack, withoutMissing } from './shared/older-tab.js';
import { askBeforeLeaving } from './shared/leaving.js';
import { downloadFile, recordingKeeper, recordingName, rescue } from './shared/recordings.js';
import { CHORD_QUALITIES, GUITAR_STRINGS, chordNotes, estimateKey, guitarChord, pitchOf, tempoSteps, toneSteps } from './shared/music.js';
import { pictureNote, pictureOf, PICTURES } from './shared/pictures.js';
import { channelsOf, openSound, waveform } from './shared/sound.js';
import { bindMenus, copyAndSay, createHistory, esc, fileLinks, fileOffer, fileOpener, goneNote, isGone, layerOpen, onFiles, NEEDS_SECURE, oneStop, reasonOf, showUndoButtons, SOUNDS, VIDEOS, whyUnavailable } from './shared/studio.js';
import { currentZone, zoneNames } from './shared/time-zones.js';
import { PERIODS, shortTimeLeft, tapCounter, timeLeft, yearlyCost } from './shared/planners.js';
import { audioFinder, parsePlaylist, trackName } from './shared/playlist.js';
import { simulateVision, VISION } from './shared/color-vision.js';
import { tiltOf, voiceFor } from './shared/device.js';
import { decodeText, encodingNote, readFileText } from './shared/decode.js';
import { showEncodings } from './shared/encoding-choice.js';
import { fieldFit, typesInFile } from './shared/file-routing.js';
import { inTurns } from './shared/turns.js';
import { prepareFilm } from './shared/film-player.js';
import { filmAddress } from './shared/touch-safari.js';
import { withLength } from './shared/webm-length.js';

// Turn stacked editor groups in Studio side rails into dock panels with chrome
// headers and collapse toggles (Pixlr/Photoshop/Acrobat/Premiere/Audacity/
// Illustrator/Canva/Bitwarden style). Dynamic props boxes ([data-layer-props],
// [data-props]) render their own dock head/body and are skipped here; the
// delegated toggle handler below still drives them.
const DOCK_PANEL_SEL = '.editor-side .editor-group, .pdf-side .editor-group, .data-side .editor-group, .video-side .editor-group, .audio-side .editor-group, .text-side .editor-group, .vector-side .editor-group, .document-side .editor-group, .social-inspector > .social-panel, .vault-inspector > .vault-panel, .gif-options > .gif-card, [data-dock-modal-body] .editor-group, [data-dock-modal-body] .social-panel';
const DOCK_SKIP = '[data-layer-props], [data-props], .navigate-panel, .dock-panel';
function enhanceDockPanels(host) {
  if (!host?.querySelectorAll) return;
  if (!host.dataset?.dockWired) {
    host.dataset.dockWired = '1';
    host.addEventListener('click', event => {
      const toggle = event.target.closest?.('[data-dock-toggle]');
      if (!toggle) return;
      const panel = toggle.closest('.dock-panel');
      if (!panel) return;
      panel.classList.toggle('is-collapsed');
      toggle.setAttribute('aria-expanded', String(!panel.classList.contains('is-collapsed')));
    });
  }
  host.querySelectorAll(DOCK_PANEL_SEL).forEach(panel => {
    if (panel.matches(DOCK_SKIP) || panel.querySelector(':scope > .dock-head')) return;
    const titleEl = panel.querySelector(':scope > strong, :scope > h4, :scope > h3');
    const body = document.createElement('div');
    body.className = 'dock-body';
    [...panel.childNodes].forEach(node => {
      if (node === titleEl) return;
      if (node.nodeType === 3 && !node.textContent.trim()) return;
      body.append(node);
    });
    const head = document.createElement('div');
    head.className = 'dock-head';
    const title = document.createElement('span');
    title.className = 'dock-title';
    title.textContent = titleEl ? titleEl.textContent.trim() : 'Panel';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dock-toggle';
    btn.dataset.dockToggle = '';
    btn.setAttribute('aria-expanded', 'true');
    btn.setAttribute('aria-label', `Collapse ${title.textContent} panel`);
    btn.innerHTML = icon('down', 15);
    head.append(title, btn);
    titleEl?.remove();
    panel.classList.add('dock-panel');
    panel.prepend(head);
    panel.append(body);
  });
}

let sharedAudio = null;
function playTone(frequency = 600, duration = 0.12) {
  try {
    sharedAudio ||= new AudioContext();
    sharedAudio.resume().catch(() => {});
    const oscillator = sharedAudio.createOscillator();
    const volume = sharedAudio.createGain();
    oscillator.frequency.value = frequency;
    volume.gain.value = 0.06;
    oscillator.connect(volume).connect(sharedAudio.destination);
    oscillator.start();
    volume.gain.exponentialRampToValueAtTime(0.001, sharedAudio.currentTime + duration);
    oscillator.stop(sharedAudio.currentTime + duration + 0.02);
  } catch { /* Audio is best-effort in headless or blocked contexts. */ }
}

// Tones at set times. Browsers call the timers of a hidden tab only once a minute, but the clock of the sound output goes
// on, so the tones are handed to it in advance. Sound is best-effort: some browsers block it.
function makeBell() {
  let audio = null, planned = [], round = 0;
  const attempt = action => { try { return action(); } catch { return undefined; } };
  function tone(at, frequency, length, ended) {
    const oscillator = audio.createOscillator();
    const volume = audio.createGain();
    oscillator.frequency.value = frequency;
    volume.gain.setValueAtTime(.06, at);
    volume.gain.exponentialRampToValueAtTime(.001, at + length);
    oscillator.connect(volume).connect(audio.destination);
    if (ended) oscillator.addEventListener('ended', ended);
    oscillator.start(at);
    oscillator.stop(at + length + .02);
    return oscillator;
  }
  const bell = {
    // Call it on a click: browsers do not allow sound before one.
    open() { attempt(() => { audio ||= new AudioContext(); audio.resume().catch(() => {}); }); },
    ring(frequency = 600, length = .11) { attempt(() => tone(audio.currentTime, frequency, length)); },
    // `tones` is a list of { in: milliseconds, frequency, length }. `rung` is called after each of them, also in a hidden tab.
    plan(tones, rung) {
      bell.cancel();
      const own = round, begin = performance.now();
      planned = tones.map(({ in: wait, ...sound }) => ({ ...sound, due: begin + wait, rung }));
      attempt(() => audio.resume().then(() => {
        if (own !== round) return;
        for (const entry of planned) {
          entry.at = audio.currentTime + Math.max(0, entry.due - performance.now()) / 1000;
          entry.oscillator = tone(entry.at, entry.frequency, entry.length, () => { if (own === round) entry.rung(); });
        }
      }).catch(() => {}));
    },
    // Rings at an even pace until cancel(). Counted on the clock of the sound output, because timers of a page come late and
    // in whole milliseconds. While it rings, a new pace counts from the last beat.
    beat(perMinute) {
      attempt(() => {
        const gap = 60 / perMinute, now = audio.currentTime, last = planned.findLast(({ at }) => at <= now);
        const sounding = planned.filter(({ at }) => at <= now);
        planned = planned.filter(({ at }) => at > now);
        bell.cancel();
        planned = sounding;
        let next = last ? Math.max(last.at + gap, now) : now + .02;
        const own = round;
        const fill = () => {
          if (own !== round || !audio) return;
          const { currentTime } = audio;
          planned = planned.filter(({ at }) => at > currentTime - 10);
          if (next < currentTime) next += Math.ceil((currentTime - next) / gap) * gap;
          for (; next < currentTime + 10; next += gap) planned.push({ at: next, oscillator: tone(next, 600, .11, fill) });
        };
        fill();
      });
    },
    cancel() {
      round++;
      for (const { oscillator } of planned) attempt(() => { oscillator.stop(); oscillator.disconnect(); });
      planned = [];
    },
    // The clock of the sound output stops while the computer sleeps, and it can run a little faster or slower than the
    // timers. Rings what is late and plans the rest anew.
    check() {
      const now = performance.now(), clock = audio?.currentTime;
      const late = planned.filter(({ due, at }) => due < now - 250 && !(at <= clock)).at(-1);
      const wrong = planned.some(({ due, at }) => due > now + 1000 && Math.abs(at - clock - (due - now) / 1000) > 0.15);
      if (!late && !wrong) return;
      bell.plan(planned.filter(({ due }) => due > now).map(({ due, frequency, length }) => ({ in: due - now, frequency, length })), planned[0].rung);
      if (late) bell.ring(late.frequency, late.length);
    },
    close() { bell.cancel(); attempt(() => audio?.close()); audio = null; },
  };
  return bell;
}

// ---- Widgets that keep a list in browser storage ----

// Shows new rows and leaves the keyboard focus at the same place: on the nearest button of the same kind, such as Delete, or on another one
// that can be pressed. Enter held down does not press that one too.
function showRows(list, rows) {
  const place = [...list.querySelectorAll('button')].indexOf(document.activeElement), kindOf = button => Object.keys(button.dataset)[0], kind = place < 0 ? '' : kindOf(document.activeElement);
  if (typeof rows === 'string') list.innerHTML = rows; else list.replaceChildren(...rows);
  if (place < 0) return;
  const [next] = [...list.querySelectorAll('button')].map((button, i) => ({ button, isOther: kindOf(button) !== kind, away: Math.abs(i - place) })).filter(({ button }) => !button.disabled)
    .sort((a, b) => a.isOther - b.isOther || a.away - b.away);
  if (!next) list.tabIndex = -1; // It says that nothing is left.
  next?.button.addEventListener('keydown', ignoreHeld);
  (next?.button || list).focus({ preventScroll: true });
}
// While its work goes on, a button takes no clicks. It is not disabled, because the page would get the focus then, and a
// keyboard or screen reader would begin at the top again. Returns what ends that.
function holdButton(button) {
  const ignore = event => event.stopImmediatePropagation();
  button.setAttribute('aria-disabled', 'true');
  button.addEventListener('click', ignore, true);
  return () => { button.removeAttribute('aria-disabled'); button.removeEventListener('click', ignore, true); };
}
// Gives the focus of a button that is about to be disabled to the one that takes its place, such as Stop after Start.
// Enter held down on the first one does not press the second.
const ignoreHeld = event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); };
function handOver(from, to) {
  if (from !== document.activeElement) return;
  to.addEventListener('keydown', ignoreHeld);
  to.focus({ preventScroll: true });
}
// What the buttons of a row call their entry for screen readers: one line of a text of any length.
function shortName(text) {
  const line = String(text ?? '').slice(0, 400).replace(/\s+/g, ' ').trim(), signs = characters(line);
  return signs.length > 60 ? signs.slice(0, 60).join('') + '…' : line;
}
const rowName = text => esc(shortName(text));
// The list without the entry that a row shows, wherever another tab has moved it, or undefined when it is gone.
function withoutEntry(list, entry, index) {
  const text = JSON.stringify(entry), same = other => JSON.stringify(other) === text;
  const at = index in list && same(list[index]) ? index : list.findIndex(same);
  return at < 0 ? undefined : list.toSpliced(at, 1);
}
// Asked before one entry of a stored list is deleted, because these lists have no Undo.
const mayDelete = (what, name) => confirm(`Delete the ${what} “${shortName(name)}”? This cannot be undone.`);
// Enter in one of these fields presses the button that adds the entry. What is still empty then gets the focus: the first
// field after an entry was added, or the one that has to be filled in.
function addOnEnter(button, fields, others = []) {
  for (const field of fields) field.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (event.repeat) return;
    button.click();
    [...fields, ...others].find(({ value }) => !value.trim())?.focus();
  });
}
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
// Tells in a status line what could not be stored. That goes away with the next change that is stored; other messages stay.
function storeTeller(status) {
  const first = status.textContent;
  let said = null;
  return (stored, failure) => {
    if (!stored) said = status.textContent = `${failure} ${saveProblem()}`;
    else if (status.textContent === said) status.textContent = first;
    return stored;
  };
}
// For what the user types or draws. What could not be stored, for example because browser storage is full, is there again
// when the tool is opened next, and the browser asks before the page is closed or reloaded. `left` is what is there again.
// `waiting` returns what is not stored yet, or undefined.
let endAskingForAll = null;
function keepUnstored(key, waiting) {
  const left = unstored.get(key), endAsking = askBeforeLeaving(() => waiting() !== undefined);
  unstored.delete(key);
  return {
    left,
    close() {
      const value = waiting();
      endAsking();
      if (value !== undefined) leaveUnstored(key, value);
    },
  };
}
function leaveUnstored(key, value) {
  unstored.set(key, value);
  endAskingForAll ??= askBeforeLeaving(() => unstored.size > 0);
}
// Keeps a half-typed entry until it is added, like the forms of the tools do. `controls` has a field for each name.
function keepDraft(id, controls) {
  const key = 'draft:' + id, names = Object.keys(controls);
  const values = () => Object.fromEntries(names.map(name => [name, controls[name].value]));
  let first = values(), failed = false;
  // Asked each time, because the setting can be changed in another tab.
  const wanted = () => load('preferences', {}).drafts !== false;
  const unsaved = keepUnstored(key, () => { soon.flush(); return failed && typed() || undefined; });
  const stored = unsaved.left || wanted() && load(key, null) || {};
  for (const name of names) if (typeof stored[name] === 'string') controls[name].value = stored[name];
  const typed = () => {
    const now = values(), changed = names.filter(name => now[name] !== first[name]);
    return changed.length ? Object.fromEntries(changed.map(name => [name, now[name]])) : null;
  };
  let last = values(); // as the user has typed it
  const store = () => { failed = wanted() && Boolean(typed() || load(key, null)) && !save(key, typed()); };
  const soon = saveSoon(store);
  if (unsaved.left) soon.later();
  for (const name of names) controls[name].addEventListener('input', () => { last = values(); soon.later(); });
  // Another tab has added its own entry and emptied the draft, but this one is still there. After erasing, nothing is
  // stored under the key, and it stays that way until the user types.
  const endWatch = watchStored(key, () => { if (typed() && isStored(key) && !load(key, null)) soon.later(); });
  // Every tab shows the draft that was stored last. When one of them adds it, the others are done with it too, unless they
  // hold something that is not in the added entry.
  const profile = currentProfile();
  const tabs = (() => { try { return new BroadcastChannel('localkit-drafts'); } catch { return null; } })();
  tabs?.addEventListener('message', ({ data }) => {
    const mine = typed();
    if (data?.profile !== profile || data.key !== key || !mine || !Object.entries(mine).every(([name, text]) => String(data.added?.[name]).startsWith(text))) return;
    for (const name of names) controls[name].value = first[name];
    last = values();
    store();
  });
  return {
    // The entry has been added, and the fields hold what the next one begins with.
    clear() {
      try { tabs?.postMessage({ profile, key, added: last }); } catch { /* the channel is closed */ }
      first = last = values();
      store();
    },
    close() { endWatch(); tabs?.close(); soon.close(); unsaved.close(); },
  };
}

// ---- Timers that go on when the user opens another page

// A timer that the user leaves keeps its panel and gets it back when its tool is opened again. `mount(panel, alarm)` fills
// the panel and returns { running(), close() }. It calls alarm(text) when the time is up.
const awayTimers = [];
const TIMER_NAMES = { timer: 'Countdown Timer', 'countdown-timer': 'Countdown', 'pomodoro-timer': 'Pomodoro Timer', stopwatch: 'Stopwatch', 'interval-timer': 'Interval Timer', metronome: 'Metronome' };
function mountTimer(host, app, widget, mount) {
  const mine = awayTimers.filter(timer => timer.widget === widget), name = TIMER_NAMES[widget];
  let timer = mine.find(({ running }) => running()) || mine.at(-1);
  if (timer) awayTimers.splice(awayTimers.indexOf(timer), 1);
  else {
    const panel = document.createElement('div');
    timer = { widget, panel };
    Object.assign(timer, mount(panel, text => {
      if (!awayTimers.includes(timer)) return;
      app.say(`${name}: ${text}`, 60000);
      setTimeout(() => { if (awayTimers.includes(timer) && !timer.running()) timer.close(); }, 2000); // when it has rung
    }));
    askBeforeLeaving(timer.running, () => false);
  }
  host.replaceChildren(timer.panel);
  return () => {
    timer.panel.remove();
    awayTimers.push(timer);
    if (timer.running()) app.say(widget === 'stopwatch' ? 'The stopwatch goes on. Open it again to see the time.' : `${name} goes on and rings when the time is up. Open it again to stop it.`);
    else timer.close();
  };
}

const formatClock = milliseconds => {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(part => String(part).padStart(2, '0')).join(':');
};

// The files that an input takes, by their names, types and contents: a Makefile is text as well. `found` holds what
// typesInFile() says about each file.
const takenBy = (input, files, found) => files.filter((file, i) => fieldFit({ accept: input.accept }, file, found[i]));
const typesInAll = files => Promise.all(files.map(typesInFile));
function feedFilesToWidget(host, files, found) {
  if (!files?.length) return true;
  const inputs = [...host.querySelectorAll('input[type="file"]')];
  const input = inputs.find(candidate => takenBy(candidate, files, found).length) || inputs[0];
  if (!input) return false;
  try {
    const transfer = new DataTransfer();
    files.forEach(f => transfer.items.add(f));
    input.files = transfer.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true; // the input may be empty again by now
  } catch { return false; }
}
// The file input of a widget or Studio, which may still be loading, that takes one of the files. Resolves to null if
// there is none.
export async function inputFor(host, files, closed = () => false) {
  const found = await typesInAll(files);
  for (let tries = 0, loaded = 0; tries < 80 && loaded < 8 && !closed(); tries++) {
    const inputs = [...host.querySelectorAll('input[type="file"]')];
    const input = inputs.find(candidate => takenBy(candidate, files, found).length);
    if (input) return input;
    if (inputs.length) loaded++;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  return null;
}
// Hands files to a widget or Studio as if they had been chosen in its file input. Resolves to false if it has no input
// that takes them, else to the files that it uses. `restored` ends when the Studio shows its last session, which would replace files opened earlier.
// `stopSaving` names a Studio whose autosave has to stop first. With `isResult` the files are the result of the tool before
// this one in a chain. The input has the attribute data-result then, so that a Studio can put the next result in its place.
export async function feedWidget(host, files, { closed = () => false, stopSaving = '', restored, isResult = false } = {}) {
  try { await restored; } catch { /* The files open without it. */ }
  const found = await typesInAll(files), input = await inputFor(host, files, closed);
  if (!input) return closed();
  if (stopSaving) await stopAutosave('autosave-' + stopSaving.replace(/-(?:suite|editor)$/, ''));
  const transfer = new DataTransfer();
  for (const file of takenBy(input, files, found).slice(0, input.multiple ? undefined : 1)) transfer.items.add(file);
  const used = [...transfer.files];
  input.files = transfer.files;
  input.toggleAttribute('data-result', isResult);
  input.dispatchEvent(new Event('change', { bubbles: true }));
  input.removeAttribute('data-result');
  return used;
}
// Hands files over once: as soon as there is an input for them, and not before the Studio has restored its
// last session, which would replace them.
async function feedWidgetWithRetry(host, files, restored) {
  try { await restored; } catch { /* The files open without it. */ }
  const found = await typesInAll(files);
  let tries = 0;
  const attempt = () => {
    if (!host.isConnected) return;
    if (feedFilesToWidget(host, files, found)) return;
    if (++tries < 40) setTimeout(attempt, 250);
  };
  attempt();
}
// `app` lets a widget keep what it has recorded, see rescue() in shared/recordings.js.
export function mountWidget(host, widget, pendingFiles, app = { keep: async () => false, say() {} }) {
  if (widget === 'keyboard') {
    host.innerHTML = '<div class="widget-panel" data-own-keys><p>Press any key while this page is focused.</p><div class="clock-face">…</div><pre class="text-output"></pre></div>';
    const onKey = event => {
      if (event.ctrlKey && event.key.toLowerCase() === 'k' || event.metaKey && event.key.toLowerCase() === 'k') return;
      if (['INPUT', 'TEXTAREA', 'BUTTON'].includes(event.target.tagName)) return;
      if ([' ', 'ArrowUp', 'ArrowDown'].includes(event.key)) event.preventDefault();
      host.querySelector('.clock-face').textContent = event.key === ' ' ? 'Space' : event.key;
      host.querySelector('pre').textContent = JSON.stringify({ key: event.key, code: event.code, location: event.location, repeat: event.repeat, alt: event.altKey, ctrl: event.ctrlKey, shift: event.shiftKey, meta: event.metaKey }, null, 2);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }
  if (['webcam-recorder', 'voice-recorder', 'screen-recorder', 'webcam-photo'].includes(widget)) return mountRecorder(host, widget, app);
  if (widget === 'world-clock') {
    host.innerHTML = '<div class="widget-panel"><label>Time zone <select aria-label="Time zone"></select></label><div class="clock-face"></div><p></p></div>';
    const select = host.querySelector('select');
    const add = zone => select.add(new Option(zone.replaceAll('_', ' '), zone));
    zoneNames().forEach(add);
    // Browsers list each zone under one name only and know more. Version 1.1.0 stored names that are older than those in the list.
    const choose = name => {
      const zone = currentZone(name);
      try { new Intl.DateTimeFormat('en', { timeZone: zone }); } catch { return false; }
      select.value = zone;
      if (!select.value) { add(zone); select.value = zone; }
      return true;
    };
    const key = 'widget:world-clock', chosen = load(key, '');
    if (!(chosen && choose(chosen))) choose(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
    const update = () => {
      const now = new Date();
      host.querySelector('.clock-face').textContent = now.toLocaleTimeString('en-GB', { timeZone: select.value });
      host.querySelector('p').textContent = now.toLocaleDateString(undefined, { timeZone: select.value, dateStyle: 'full' });
    };
    const interval = setInterval(update, 250);
    select.addEventListener('change', () => { save(key, select.value); update(); });
    update();
    return () => clearInterval(interval);
  }
  const custom = {
    'emoji-picker': mountEmojiPicker, 'scratchpad': mountScratchpad, 'whiteboard': mountWhiteboard,
    'easing-editor': mountEasingEditor, 'box-model': mountBoxModel, 'flex-playground': mountFlexPlayground,
    'grid-playground': mountGridPlayground, 'tap-tempo': mountTapTempo, 'interval-timer': mountIntervalTimer,
    'countdown-board': mountCountdownBoard, 'piano-keyboard': mountPiano, 'speech': mountSpeech, 'kanban-board': mountKanban,
    'audio-trim-widget': mountAudioTrim, 'video-trim-widget': mountVideoTrim,
    'barcode-scanner': mountBarcodeScanner, 'secure-notes': mountSecureNotes, 'font-specimen': mountFontSpecimen,
    'clipboard-manager': mountClipboardManager, 'snippets': mountSnippets, 'habit-tracker': mountHabitTracker,
    'budget-tracker': mountBudgetTracker, 'noise-mixer': mountNoiseMixer,
    'm3u-player': mountM3uPlayer, 'eyedropper-picker': mountEyedropper, 'serial-console': mountSerialConsole,
    'bubble-level': mountBubbleLevel, 'camera-filters': mountCameraFilters, 'flashcards': mountFlashcards,
    'typing-test': mountTypingTest, 'ear-trainer': mountEarTrainer, 'chord-library': mountChordLibrary,
    'logic-gates': mountLogicGates, 'fake-terminal': mountFakeTerminal, 'snake-game': mountSnake,
    'minesweeper': mountMinesweeper, 'game-2048': mountGame2048, 'subscriptions-tracker': mountSubscriptions,
    'calendar-planner': mountCalendarPlanner, 'days-until': mountDaysUntil, 'bpm-key-finder': mountBpmKey,
    'colorblind-simulator': mountColorblind, 'gif-editor': lazySuite(() => ({ mountGifEditor }), 'mountGifEditor'),
    'image-editor': lazySuite(() => import('./image-editor.js'), 'mountImageEditor'),
    'pdf-suite': lazySuite(() => import('./suite-pdf.js'), 'mountPdfStudio'),
    'data-suite': lazySuite(() => import('./suite-data.js'), 'mountDataStudio'),
    'video-suite': lazySuite(() => import('./suite-video.js'), 'mountVideoStudio'),
    'audio-suite': lazySuite(() => import('./suite-audio.js'), 'mountAudioStudio'),
    'text-suite': lazySuite(() => import('./suite-text.js'), 'mountTextStudio'),
    'vector-suite': lazySuite(() => import('./suite-vector.js'), 'mountVectorStudio'),
    'document-suite': lazySuite(() => import('./suite-docs.js'), 'mountDocumentStudio'),
    'social-suite': lazySuite(() => import('./suite-social.js'), 'mountSocialStudio'),
    'vault-suite': lazySuite(() => import('./suite-vault.js'), 'mountVaultSuite'),
  };
  // The function that a widget returns ends it. It can carry `restored`, a promise that ends when the widget
  // shows its last session.
  function lazySuite(loadModule, mountName) {
    return host => {
      let inner = null;
      let cancelled = false;
      const wait = text => {
        if (cancelled || inner || host.querySelector('[data-load-problem]')) return;
        if (!host.querySelector('[data-studio-wait]')) host.innerHTML = '<div class="widget-panel" data-studio-wait><p role="status"></p></div>';
        host.querySelector('[role=status]').textContent = text;
      };
      const restored = new Promise(done => {
        setTimeout(() => { if (!cancelled && !inner) showLoading(host); }, 400);
        const load = () => Promise.resolve()
          .then(() => Promise.all([loadModule(), prepareAutosave('autosave-' + widget.replace(/-(suite|editor)$/, ''), wait)]))
          .then(([module]) => { if (!cancelled) { host.replaceChildren(); inner = module[mountName](host, app); enhanceDockPanels(host); } done(inner?.restored); })
          .catch(error => { console.error('Studio failed to load', error); if (!cancelled) showLoadProblem(host, error, load); });
        load();
      });
      const leave = () => {
        cancelled = true;
        const mounted = inner;
        inner = null;
        if (typeof mounted === 'function') mounted();
        else if (mounted && typeof mounted.then === 'function') mounted.then(fn => { try { fn?.(); } catch { /* already gone */ } }).catch(() => {});
      };
      return Object.assign(leave, { restored });
    };
  }
  if (custom[widget]) {
    const cleanup = custom[widget](host, app);
    if (pendingFiles?.length) feedWidgetWithRetry(host, pendingFiles, cleanup?.restored);
    return cleanup;
  }
  return mountTimer(host, app, widget, (host, alarm) => fillTimer(host, alarm, widget));
}

function fillTimer(host, alarm, widget) {
  let timer = null, start = 0, elapsed = 0, notified = false, amount = 0; // `amount` is the number of minutes or beats in use
  const countdown = widget !== 'stopwatch';
  const pomodoro = widget === 'pomodoro-timer';
  const ticks = widget === 'metronome';
  host.innerHTML = `<div class="widget-panel">
    ${countdown ? `<label>${ticks ? 'Beats per minute' : 'Minutes'} <input type="number" min="${ticks ? 20 : .01}" max="${ticks ? 300 : 10080}" step="any" required value="${ticks ? 100 : pomodoro ? 25 : 5}"></label>` : ''}
    <div class="clock-face"></div>
    <div class="widget-controls"><button class="button primary-button" data-start>Start</button><button class="button secondary-button" data-pause>Pause</button><button class="button secondary-button" data-reset>Reset</button>${widget === 'stopwatch' ? '<button class="button secondary-button" data-lap>Lap</button>' : ''}${pomodoro ? '<button class="button secondary-button" data-break>5-minute break</button>' : ''}</div>
    <p role="status"></p><ol></ol>
  </div>`;
  const input = host.querySelector('input');
  const face = host.querySelector('.clock-face');
  const status = host.querySelector('[role=status]');
  const bell = makeBell();
  function stop() { clearInterval(timer); timer = null; bell.cancel(); }
  function update() {
    const delta = elapsed + (timer ? performance.now() - start : 0);
    const remaining = countdown ? amount * 60000 - delta : delta;
    bell.check();
    // The time that is left is rounded up, so that it reaches 0 when it is over. A millisecond is left to the rounding of numbers.
    const shown = countdown ? Math.ceil((remaining - 1) / 1000) * 1000 : remaining;
    face.textContent = input && !timer && !input.value ? '—' : ticks ? amount + ' BPM' : formatClock(shown);
    if (countdown && !ticks && shown <= 0 && timer && !notified) {
      notified = true; elapsed += performance.now() - start; status.textContent = 'Time’s up.';
      // The planned tone is just beginning, so it must not be cancelled.
      clearInterval(timer); timer = null;
      setTimeout(bell.check, 300);
      alarm('time’s up.');
    }
  }
  function reset(text) { stop(); elapsed = 0; notified = false; amount = Number(input?.value); status.textContent = text; update(); }
  let typing = null;
  const useTempo = () => { if (timer && Number(input.value) !== amount && input.checkValidity()) { amount = Number(input.value); update(); bell.beat(amount); } };
  input?.addEventListener('input', () => {
    clearTimeout(typing);
    if (!timer) reset(''); else if (ticks) typing = setTimeout(useTempo, 500);
  });
  // While it runs, a number counts when it is complete. The metronome also takes it over after a short pause.
  input?.addEventListener('change', () => {
    if (!timer || Number(input.value) === amount || !input.reportValidity()) return;
    if (ticks) useTempo(); else reset('The time was changed. Press Start.');
  });
  host.querySelector('[data-start]').addEventListener('click', () => {
    if (timer) return;
    if (input && !input.checkValidity()) { input.reportValidity(); return; }
    if (notified) elapsed = 0;
    status.textContent = '';
    notified = false;
    bell.open();
    start = performance.now();
    amount = Number(input?.value);
    timer = setInterval(update, 100);
    if (ticks) bell.beat(amount); else if (countdown) bell.plan([{ in: amount * 60000 - elapsed, frequency: 880, length: .11 }], update);
    update();
  });
  host.querySelector('[data-pause]').addEventListener('click', () => {
    if (timer) elapsed += performance.now() - start;
    stop(); update();
  });
  host.querySelector('[data-reset]').addEventListener('click', () => {
    host.querySelector('ol').replaceChildren(); reset('');
  });
  host.querySelector('[data-lap]')?.addEventListener('click', () => {
    const lap = document.createElement('li');
    lap.textContent = face.textContent;
    host.querySelector('ol').append(lap);
  });
  host.querySelector('[data-break]')?.addEventListener('click', () => {
    input.value = '5';
    reset('Break ready.');
  });
  reset('');
  return { running: () => Boolean(timer) && !ticks, close: () => { stop(); bell.close(); } };
}

// Browsers have different names and words for the same reason. Safari says "Invalid constraint" when there is no camera.
function whyNotRecorded(error, device) {
  if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') return `The browser did not allow access to the ${device}. Allow it in the settings of the browser for this page, then try again.`;
  if (error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError') return `No ${device} was found on this device.`;
  if (error?.name === 'NotReadableError' || error?.name === 'AbortError') return `The ${device} does not answer. Another program may be using it.`;
  return error.message;
}
function mountRecorder(host, widget, app) {
  const screen = widget === 'screen-recorder';
  const camera = widget.startsWith('webcam');
  const snapshot = widget === 'webcam-photo';
  const kind = snapshot ? 'camera-photo' : (screen ? 'screen' : camera ? 'camera' : 'audio') + '-recording';
  host.innerHTML = `<div class="widget-panel">
    <div class="widget-controls"><button data-start class="button primary-button">Start</button><button data-stop class="button secondary-button" disabled>${snapshot ? 'Take photo' : 'Stop'}</button></div>
    <p role="status"></p><video autoplay muted playsinline hidden></video><div data-output></div>
  </div>`;
  const start = host.querySelector('[data-start]');
  const end = host.querySelector('[data-stop]');
  const status = host.querySelector('[role=status]');
  const preview = host.querySelector('video');
  const output = host.querySelector('[data-output]');
  const links = fileLinks();
  let stream, recorder, made = 0, disposed = false, finishing = 0; // `finishing` counts recordings that are not shown yet
  const recording = () => recorder?.state === 'recording' || recorder?.state === 'paused';
  // While the next recording runs, the line keeps saying so.
  const sayDone = text => { if (!recording()) status.textContent = oneStop(text); };
  const keeper = recordingKeeper(app, () => recording() || finishing > 0);
  function stop() {
    if (recording()) recorder.stop();
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    preview.srcObject = null;
    preview.hidden = true;
    start.disabled = false;
    handOver(end, start);
    end.disabled = true;
  }
  async function show(blob, name) {
    if (disposed) { await rescue(app, blob, name); return; }
    const media = document.createElement(snapshot ? 'img' : camera || screen ? 'video' : 'audio');
    const slot = ++made, link = links.link(blob, name, slot);
    link.textContent = 'Download ' + name; link.className = 'button secondary-button';
    if (!snapshot) media.controls = true;
    const entry = document.createElement('div');
    entry.dataset.slot = slot;
    entry.append(media, link);
    if (media.localName === 'video') prepareFilm(media, blob);
    media.src = media.localName === 'video' ? filmAddress(link.href) : link.href;
    // What could not be kept stays here beside the new one.
    for (const older of [...output.children]) if (!keeper.open(older.querySelector('a'))) { older.remove(); links.release(Number(older.dataset.slot)); }
    output.prepend(entry);
    sayDone('Ready to download.');
    if (!await keeper.add(link, blob, name) && !disposed && keeper.open(link)) sayDone('Ready to download. It is not kept in Your Files.');
  }
  start.addEventListener('click', async () => {
    const devices = isSecureContext && navigator.mediaDevices;
    if (!devices || (screen && !devices.getDisplayMedia)) { status.textContent = whyUnavailable(screen ? 'This browser cannot record the screen.' : 'This browser cannot record.'); return; }
    const release = holdButton(start);
    try {
      const result = screen ? await devices.getDisplayMedia({ video: true, audio: true }) :
        await devices.getUserMedia({ video: camera, audio: !snapshot });
      if (disposed) { result.getTracks().forEach(track => track.stop()); return; }
      stream = result;
      if (camera || screen) { preview.hidden = false; preview.srcObject = stream; }
      for (const track of result.getTracks()) track.addEventListener('ended', () => {
        if (stream !== result) return;
        stop();
        if (snapshot) status.textContent = 'The camera has stopped.';
      });
      if (!snapshot) {
        const chunks = [], own = recorder = new MediaRecorder(stream);
        let startedAt = 0;
        own.onstart = () => { startedAt = performance.now(); };
        own.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
        own.onstop = async () => {
          if (!chunks.length) { sayDone('Nothing was recorded.'); return; }
          // The type is not known before the recording has started.
          const type = own.mimeType || chunks[0].type, name = recordingName(kind, type), blob = new Blob(chunks, { type });
          sayDone('Finishing the recording…');
          finishing++;
          const whole = await withLength(blob, startedAt && performance.now() - startedAt).catch(() => blob);
          finishing--;
          void show(whole, name);
        };
        own.start(200);
      }
      end.disabled = false;
      handOver(start, end);
      start.disabled = true;
      status.textContent = snapshot ? 'Camera ready.' : 'Recording…';
    } catch (error) { stop(); status.textContent = screen ? error.message : whyNotRecorded(error, camera ? snapshot ? 'camera' : 'camera or microphone' : 'microphone'); } finally { release(); }
  });
  end.addEventListener('click', async () => {
    if (!snapshot) { stop(); return; }
    if (!preview.videoWidth) { status.textContent = 'Wait for the camera preview.'; return; }
    const name = recordingName(kind, 'image/png'), release = holdButton(end); // A double click takes one photo.
    try {
      const canvas = canvasOf(preview.videoWidth, preview.videoHeight);
      canvas.getContext('2d').drawImage(preview, 0, 0);
      const blob = await imageBlob(canvas);
      stop();
      void show(blob, name);
    } catch (error) { if (!disposed) status.textContent = 'The photo was not taken. ' + error.message; } finally { release(); }
  });
  return () => {
    disposed = true;
    stop(); // A running recording ends up in show(), which keeps it.
    keeper.leave();
    links.clear();
  };
}

const emojiData = [
  ['😀', 'grinning face smile happy'], ['😁', 'beaming face smile'], ['😂', 'joy tears laughing'], ['🤣', 'rofl laughing'], ['😊', 'blushing smile'], ['😍', 'heart eyes love'], ['😎', 'sunglasses cool'], ['🤔', 'thinking'], ['😅', 'sweat smile nervous'], ['😴', 'sleeping tired'], ['🥳', 'party'], ['😢', 'crying sad'], ['😭', 'loud crying'], ['😡', 'rage angry'], ['🥶', 'cold frozen'], ['🤯', 'mind blown exploding'], ['😱', 'scream fear'], ['🤗', 'hugging'], ['🫡', 'saluting'], ['🤫', 'shushing secret'],
  ['👍', 'thumbs up like yes'], ['👎', 'thumbs down'], ['👏', 'clapping applause'], ['🙌', 'raised hands celebrate'], ['🙏', 'praying thanks please'], ['💪', 'strong muscle'], ['👋', 'waving hello'], ['🤝', 'handshake deal'], ['✌️', 'victory peace'], ['🤞', 'crossed fingers luck'], ['👀', 'eyes watch'], ['🧠', 'brain'], ['💅', 'nails'], ['🦾', 'robot arm'],
  ['❤️', 'red heart love'], ['💔', 'broken heart'], ['💯', 'hundred points perfect'], ['🔥', 'fire hot lit'], ['⭐', 'star'], ['✨', 'sparkles'], ['💥', 'collision boom'], ['⚡', 'lightning zap'], ['💡', 'idea light bulb'], ['❄️', 'snowflake'], ['🌈', 'rainbow'], ['☀️', 'sun'], ['🌙', 'moon night'],
  ['🐶', 'dog puppy'], ['🐱', 'cat kitten'], ['🦊', 'fox'], ['🐼', 'panda'], ['🐸', 'frog'], ['🦄', 'unicorn'], ['🐙', 'octopus'], ['🦉', 'owl'], ['🐝', 'bee'], ['🦋', 'butterfly'],
  ['🍕', 'pizza'], ['🍔', 'burger'], ['🍺', 'beer'], ['☕', 'coffee tea'], ['🍩', 'donut'], ['🍎', 'apple fruit'], ['🍓', 'strawberry'], ['🥑', 'avocado'], ['🌮', 'taco'], ['🍦', 'ice cream'],
  ['⚽', 'soccer football ball'], ['🏀', 'basketball'], ['🎮', 'games controller'], ['🎸', 'guitar music'], ['🎲', 'dice'], ['🎯', 'target'], ['🧩', 'puzzle'],
  ['🚗', 'car'], ['✈️', 'airplane travel'], ['🚀', 'rocket space'], ['🏠', 'house home'], ['🚲', 'bicycle bike'], ['⛵', 'sailboat'],
  ['📱', 'phone mobile'], ['💻', 'laptop computer'], ['⌚', 'watch smartwatch'], ['📷', 'camera photo'], ['🔑', 'key password'], ['💰', 'money bag'], ['🎁', 'gift present'], ['⏰', 'alarm clock time'], ['📚', 'books reading'], ['✏️', 'pencil write'], ['🔔', 'bell notification'], ['💬', 'chat bubble message'], ['🔍', 'magnifying search'], ['✅', 'check mark done'], ['❌', 'cross mark'], ['⚠️', 'warning'], ['ℹ️', 'info'],
  ['🌍', 'earth world globe'], ['🔒', 'lock locked secure'], ['🔓', 'unlocked open'], ['🛠️', 'tools hammer wrench'], ['📌', 'pin'], ['📎', 'paperclip attachment'], ['🧲', 'magnet'], ['💾', 'floppy save disk'],
];
function mountEmojiPicker(host) {
  host.innerHTML = `<div class="widget-panel"><label>Search <input type="search" data-query placeholder="smile, cat, fire…"></label><div class="emoji-grid" role="group" aria-label="Emoji"></div><p role="status">Click an emoji to copy it.</p></div>`;
  const grid = host.querySelector('.emoji-grid');
  const status = host.querySelector('[role=status]');
  const render = query => {
    const needle = query.trim().toLowerCase();
    const matches = emojiData.filter(([emoji, name]) => !needle || name.includes(needle) || emoji.includes(needle));
    grid.replaceChildren(...matches.map(([emoji, name]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = emoji;
      button.title = name;
      button.setAttribute('aria-label', name);
      button.addEventListener('click', () => copyAndSay(emoji, text => { status.textContent = text; }, 'Copied ' + emoji));
      return button;
    }));
    status.textContent = matches.length ? 'Click an emoji to copy it.' : 'No emoji match that search.';
  };
  host.querySelector('[data-query]').addEventListener('input', event => render(event.target.value));
  render('');
  return () => {};
}
function mountScratchpad(host) {
  host.innerHTML = `<div class="widget-panel"><textarea rows="12" aria-label="Scratchpad" style="width:100%"></textarea><div class="widget-controls"><input data-filename value="notes" aria-label="Download file name" style="width:130px"><button class="button secondary-button" data-download>Download .md</button><button class="button secondary-button" data-clear>Clear</button><span role="status"></span></div></div>`;
  const area = host.querySelector('textarea');
  const status = host.querySelector('[role=status]');
  let failed = false;
  const unsaved = keepUnstored('scratchpad', () => { soon.flush(); return failed ? { stored, text: area.value } : undefined; });
  let stored = unsaved.left?.stored ?? load('scratchpad', ''); // the text as this tab has last read or stored it
  area.value = unsaved.left?.text ?? stored;
  const amount = (number, unit) => `${number} ${unit}${number === 1 ? '' : 's'}`;
  const counts = () => { status.textContent = `${amount(countWords(area.value), 'word')} · ${amount(countCharacters(area.value), 'char')}${failed ? ' · Not saved. ' + saveProblem() : ''}`; };
  const show = text => {
    if (area.value === text) return;
    const { selectionStart, selectionEnd, scrollTop } = area;
    area.value = text;
    area.setSelectionRange(selectionStart, selectionEnd);
    area.scrollTop = scrollTop;
    counts();
  };
  const store = () => {
    const before = stored, mine = area.value;
    failed = !changeStored('scratchpad', '', theirs => mergeText(before, theirs, mine));
    if (!failed) { stored = load('scratchpad', ''); show(stored); }
    counts();
  };
  const soon = saveSoon(store);
  // What this tab could not store is joined with the text of the other tab.
  const endWatch = watchStored('scratchpad', () => { if (failed) soon.later(); else if (!soon.waiting) { stored = load('scratchpad', ''); show(stored); } });
  const endOlder = watchOlderTabs(host, 'scratchpad', '', lineParts);
  if (unsaved.left) store();
  counts();
  // Counting a long text takes longer than the time between two keys, so that waits until it is stored.
  area.addEventListener('input', () => { if (area.value.length < 20000) counts(); soon.later(); });
  host.querySelector('[data-download]').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([area.value], { type: 'text/markdown' }));
    const link = document.createElement('a');
    link.href = url; link.download = fileName(host.querySelector('[data-filename]').value.trim().replace(/\.md$/i, ''), { fallback: 'notes' }) + '.md'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  host.querySelector('[data-clear]').addEventListener('click', () => {
    if (area.value.trim() && !confirm('Delete all text in the scratchpad? This cannot be undone.')) return;
    area.value = '';
    counts();
    store();
    area.focus();
  });
  return () => { soon.close(); endWatch(); endOlder(); unsaved.close(); };
}
function mountWhiteboard(host) {
  host.innerHTML = `<div class="widget-panel"><div class="widget-controls"><label>Color <input type="color" data-color value="#d3f578"></label><label>Width <input type="range" data-width min="1" max="30" value="4"></label><button class="button secondary-button" data-undo disabled>Undo</button><button class="button secondary-button" data-clear>Clear</button><button class="button secondary-button" data-download>Download PNG</button></div><canvas width="900" height="500" role="img" aria-label="Drawing board" style="width:100%;height:auto;background:#1a1d1c;border:1px solid #333;border-radius:8px;touch-action:none"></canvas><p role="status">Draw with mouse or touch. The board is kept in this browser and stays in sync across open tabs.</p></div>`;
  const canvas = host.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const undoButton = host.querySelector('[data-undo]'), noRedo = document.createElement('button'); // the board has Undo only
  const picture = () => canvas.toDataURL('image/png');
  const wipe = () => { ctx.fillStyle = '#1a1d1c'; ctx.fillRect(0, 0, canvas.width, canvas.height); };
  const copy = () => { const same = canvasOf(canvas.width, canvas.height); same.getContext('2d').drawImage(canvas, 0, 0); return same; };
  const paint = image => { wipe(); ctx.drawImage(image, 0, 0); };
  function draw({ color, width, points }, from = 1) {
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.arc(...points[from - 1], width / 2, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(...points[from - 1]);
    for (const point of points.slice(from)) ctx.lineTo(...point);
    ctx.stroke();
  }
  const history = createHistory({ capture: copy, restore: paint, limit: 25, onChange: ({ canUndo }) => showUndoButtons(undoButton, noRedo, { canUndo, canRedo: false }) });
  wipe();
  history.reset();

  // The stored board takes a while to load, and another tab can have a newer one. Strokes drawn until then stay on top, and
  // nothing is stored before. In a tab in the background decode() ends only when the user goes there, so this waits for the
  // load event.
  let stroke = null, pen = null, loaded = false, answering = false, settled = false, failed = false, early = [];
  let fresh = []; // the strokes of this tab that are not stored yet, or null when something was undone or cleared after them
  const open = source => new Promise(done => {
    if (typeof source !== 'string' || !source.startsWith('data:image/')) { done(null); return; }
    const image = new Image();
    image.onload = () => done(image);
    image.onerror = () => done(null);
    image.src = source;
  });
  function begin(image) {
    if (!image || settled) return;
    paint(image);
    history.reset();
    for (const drawn of early) { draw(drawn); history.commit('Draw'); }
    if (stroke) draw(stroke);
  }
  const key = 'widget:whiteboard'; // one board for all tabs, unlike the projects of the Studios
  const unsaved = keepUnstored(key, () => { soon.flush(); return failed ? { board: picture(), strokes: fresh } : undefined; });
  if (unsaved.left) fresh = unsaved.left.strokes;
  const settle = () => { settled = true; early = []; };
  const restored = open(unsaved.left?.board || load(key, '')).then(image => {
    begin(image);
    loaded = true;
    // Another tab answers at once, or not at all.
    setTimeout(() => { if (!answering) settle(); }, 3000);
  });
  const whenLoaded = action => { if (loaded) action(); else void restored.then(action); };
  const kept = storeTeller(host.querySelector('[role=status]'));
  const store = () => whenLoaded(() => {
    failed = !kept(save(key, picture()), 'The board was not saved.');
    if (!failed) fresh = [];
  });
  const soon = saveSoon(store);
  if (unsaved.left) soon.later();

  const profile = currentProfile(), id = newId();
  const boardChannel = (() => { try { return new BroadcastChannel('localkit-whiteboard'); } catch { return null; } })();
  const tell = message => { try { boardChannel?.postMessage({ profile, ...message }); } catch { /* board too large to sync */ } };
  function add(drawn) {
    if (!settled) early.push(drawn);
    history.commit('Draw');
  }
  async function receive({ profile: owner, stroke: drawn, image, clear, ask, answer, board }) {
    // A tab that still shows version 1.1.0 names no profile and stores nothing.
    if (owner && owner !== profile) return;
    if (ask) { if (loaded) tell({ answer: ask, board: picture() }); return; }
    if (answer) {
      if (answer !== id || settled) return;
      const newest = await open(board);
      if (!newest) { answering = false; return; }
      // What could not be stored when the tool was left is not on the board of the other tab, which gets it now.
      const missing = unsaved.left && { ...unsaved.left };
      if (missing?.strokes) early.unshift(...missing.strokes);
      if (!missing || missing.strokes) begin(newest); else await restored;
      loaded = true;
      settle();
      if (missing) { tell({ image: picture() }); soon.later(); }
      return;
    }
    if (drawn) { draw(drawn); add(drawn); }
    else if (clear || image) {
      const next = clear ? null : await open(image);
      await restored; // Undo then brings the stored board back.
      if (!clear && !next) return;
      settle();
      fresh = [];
      if (clear) wipe(); else paint(next);
      if (stroke) draw(stroke);
      history.commit(clear ? 'Clear' : 'Change');
    }
    if (!owner) soon.later();
  }
  let messages = Promise.resolve();
  boardChannel?.addEventListener('message', ({ data }) => {
    if (data?.answer === id) answering = true;
    messages = messages.then(() => receive(data || {})).catch(() => {});
  });
  tell({ ask: id });

  const point = event => {
    const rect = canvas.getBoundingClientRect();
    return [(event.clientX - rect.left) * canvas.width / rect.width, (event.clientY - rect.top) * canvas.height / rect.height];
  };
  canvas.addEventListener('pointerdown', event => {
    if (stroke || event.button !== 0) return;
    pen = event.pointerId;
    stroke = { color: host.querySelector('[data-color]').value, width: Number(host.querySelector('[data-width]').value), points: [point(event)] };
    draw(stroke);
    try { canvas.setPointerCapture(pen); } catch { /* the pointer is gone already */ }
  });
  canvas.addEventListener('pointermove', event => {
    if (!stroke || event.pointerId !== pen) return;
    stroke.points.push(point(event));
    draw(stroke, stroke.points.length - 1);
  });
  const finish = () => {
    if (!stroke) return;
    const drawn = stroke;
    stroke = null;
    fresh?.push(drawn);
    add(drawn);
    // Version 1.1.0 takes the whole picture, which is not there before the board is loaded.
    tell({ stroke: drawn, ...(loaded && { image: picture() }) });
    soon.later();
  };
  const lift = event => { if (event.pointerId === pen) finish(); };
  canvas.addEventListener('pointerup', lift);
  canvas.addEventListener('pointercancel', lift);
  canvas.addEventListener('lostpointercapture', lift);
  undoButton.addEventListener('click', () => whenLoaded(() => {
    // The button can still be pressed while it keeps the focus.
    if (!history.canUndo) return;
    settle();
    fresh = null;
    history.undo();
    tell({ image: picture() });
    soon.later();
  }));
  host.querySelector('[data-clear]').addEventListener('click', () => whenLoaded(() => {
    settle();
    fresh = null;
    wipe();
    history.commit('Clear');
    tell({ clear: true });
    soon.later();
  }));
  host.querySelector('[data-download]').addEventListener('click', () => whenLoaded(async () => {
    try { downloadFile(await imageBlob(canvas), 'whiteboard.png'); } catch (error) { host.querySelector('[role=status]').textContent = 'The board was not downloaded. ' + reasonOf(error); }
  }));
  return () => {
    finish();
    soon.close();
    unsaved.close();
    try { boardChannel?.close(); } catch { /* ignore */ }
  };
}
// Finds the codes in a picture or video with the browser's own detector, or with the bundled reader in a worker where the
// browser has none.
async function codeFinder() {
  let native = null, worker = null, asked = 0;
  const waiting = new Map();
  try {
    // Chromium on Linux can have the detector without any format.
    const formats = 'BarcodeDetector' in window && await BarcodeDetector.getSupportedFormats?.();
    if (formats === undefined || formats.length) native = new BarcodeDetector();
  } catch { /* the bundled reader takes over */ }
  function read(source, width, height, thorough) {
    const scale = Math.min(1, (thorough ? 4096 : 1280) / Math.max(width, height));
    const canvas = canvasOf(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (scale < 1) drawSmooth(ctx, source, 0, 0, canvas.width, canvas.height); else ctx.drawImage(source, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (!worker) {
      worker = new Worker(new URL('./shared/barcode-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data: answer }) => {
        // The next picture gets a new worker, because some browsers remember a file that could not be loaded.
        if (answer.error) { close({ message: answer.error }); return; }
        waiting.get(answer.id)?.done(answer.codes);
        waiting.delete(answer.id);
      };
      worker.onerror = close;
    }
    return new Promise((done, fail) => {
      waiting.set(++asked, { done, fail });
      worker.postMessage({ id: asked, thorough, picture: { width: canvas.width, height: canvas.height, data } }, [data.buffer]);
    });
  }
  function close(event) {
    worker?.terminate();
    worker = null;
    const problem = waiting.size && event && workerProblem(event, 'The barcode reader');
    for (const { fail } of waiting.values()) fail(problem || new Error('Stopped.'));
    waiting.clear();
  }
  return {
    close,
    async inPicture(bitmap) {
      const codes = native ? await native.detect(bitmap).catch(() => []) : [];
      return codes.length ? codes : read(bitmap, bitmap.width, bitmap.height, true);
    },
    inVideo: video => native ? native.detect(video).catch(() => []) : read(video, video.videoWidth, video.videoHeight, false),
  };
}
function mountBarcodeScanner(host) {
  host.innerHTML = `<div class="widget-panel"><div class="widget-controls"><button type="button" class="button primary-button" data-start>Start camera</button><button type="button" class="button secondary-button" data-stop disabled>Stop</button><label>Or still image <input type="file" data-file accept="${PICTURES}"></label></div><video autoplay playsinline muted hidden style="width:100%;border-radius:8px"></video><p role="status">Reads QR codes, product barcodes and other common codes in this browser.</p><ul data-results></ul></div>`;
  const video = host.querySelector('video');
  const status = host.querySelector('[role=status]');
  const list = host.querySelector('[data-results]');
  const startButton = host.querySelector('[data-start]');
  const stopButton = host.querySelector('[data-stop]');
  const seen = new Set();
  let stream = null, next = 0, finder = null, closed = false, chosen = null;
  const reader = () => finder ||= codeFinder();
  const addResult = (raw, format) => {
    const key = format + ':' + raw;
    if (seen.has(key)) return;
    seen.add(key);
    const li = document.createElement('li');
    li.innerHTML = '<code></code> <small></small> <button type="button" class="text-button">Copy</button>';
    li.querySelector('code').textContent = raw;
    li.querySelector('small').textContent = format;
    li.querySelector('button').setAttribute('aria-label', 'Copy ' + shortName(raw));
    li.querySelector('button').addEventListener('click', () => copyAndSay(raw, text => { status.textContent = text; }));
    list.prepend(li);
    status.textContent = `Detected ${seen.size} code${seen.size === 1 ? '' : 's'}`;
  };
  const stop = () => {
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    clearTimeout(next);
    video.srcObject = null;
    video.hidden = true;
    startButton.disabled = false;
    handOver(stopButton, startButton);
    stopButton.disabled = true;
  };
  const scanFrame = async own => {
    if (video.videoWidth) {
      try {
        const codes = await (await reader()).inVideo(video);
        if (stream !== own) return;
        for (const code of codes) addResult(code.rawValue, code.format || 'code');
      } catch (error) { if (stream === own) { stop(); status.textContent = error.message; } return; }
    }
    if (stream === own) next = setTimeout(scanFrame, 120, own);
  };
  startButton.addEventListener('click', async () => {
    const release = holdButton(startButton);
    let media;
    try { media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); }
    catch { status.textContent = whyUnavailable('Camera access was denied or unavailable.') + ' A still image works too.'; return; } finally { release(); }
    if (closed) { media.getTracks().forEach(track => track.stop()); return; }
    stream = media;
    for (const track of media.getTracks()) track.addEventListener('ended', () => { if (stream === media) { stop(); status.textContent = 'The camera has stopped.'; } });
    video.srcObject = media;
    video.hidden = false;
    stopButton.disabled = false;
    handOver(startButton, stopButton);
    startButton.disabled = true;
    status.textContent = 'Point the camera at a QR or barcode.';
    void scanFrame(media);
  });
  stopButton.addEventListener('click', stop);
  const findCodes = fileOpener(async file => {
    const bitmap = await pictureOf(file, { side: 1200 });
    if (file === chosen) status.textContent = `Looking for codes in ${file.name}. This can take some seconds…`;
    try { return await (await reader()).inPicture(bitmap); } finally { bitmap.close(); }
  }, message => { status.textContent = message; });
  onFiles(host.querySelector('[data-file]'), async ([file]) => {
    chosen = file;
    const codes = await findCodes(file);
    if (!codes) return;
    for (const code of codes) addResult(code.rawValue, code.format || 'code');
    status.textContent = codes.length ? `Found ${codes.length} code${codes.length === 1 ? '' : 's'}.` : 'No code found in that image.';
  }, { keep: true });
  return () => {
    closed = true;
    stop();
    findCodes.close();
    finder?.then(({ close }) => close());
  };
}
// What is still being encrypted and stored. A tool that is opened again waits for the one that the user has just left,
// because a note without room in the vault stands in `unstored` only after that.
let notesLeaving = Promise.resolve();
// For the questions about what a tab of version 1.1.0 has dropped (older-tabs.js). What that is stands in the note only
// encrypted, as `kept`. A change makes it before it stores: text of the vault -> what writeLast() gets.
const lastNotes = new Map();
const noteParts = notes => listParts(({ title, body, draft }) => (title || body) + (draft ? ' (not added yet)' : '')).parts(notes).map(part => ({ ...part, isDraft: Boolean(part.item.draft) }));
function mountSecureNotes(host) {
  let passphrase = '', closed = false, creating = false, view = 0;
  let cache = null, made = null; // { data, notes }: the stored text whose notes are shown, and the one that change() has made last
  let form = null; // while the vault is open: { typed(), id, stored } for the note that is being written
  const vault = () => load('vault', null);
  const damaged = 'The stored notes are damaged and cannot be read.';
  const explain = (error, wrong) => error.name === 'DecryptError' ? wrong : loadProblem(error) || damaged;
  async function read(sealed, secret) {
    const known = secret === passphrase && [cache, made].find(text => text?.data === sealed.data);
    if (known) return known.notes;
    const list = JSON.parse(await decryptText(sealed, secret));
    if (!Array.isArray(list)) throw new Error(damaged);
    return list.filter(note => note && typeof note === 'object').map(note => ({ ...note, title: String(note.title ?? ''), body: String(note.body ?? '') }));
  }
  followStored('vault', (before, text) => {
    const last = readLast('vault');
    writeLast('vault', lastNotes.get(text) || { text, ...emptyNote() });
    return () => writeLast('vault', last);
  });
  const sealNote = async (text, note, secret) => ({ text, ...emptyNote(), ...(Object.values(note).some(list => list.length) && { kept: await encryptText(JSON.stringify(note), secret) }) });
  // What is open about the stored notes, `text` with `notes`. With `isLive` this tab has seen everything that was stored.
  async function openQuestions(text, notes, secret, isLive) {
    const last = readLast('vault');
    if (!last) return emptyNote();
    // With another passphrase it belongs to an earlier vault.
    const unreadable = error => { if (loadProblem(error)) throw error; return null; };
    const note = last.kept && await decryptText(last.kept, secret).then(JSON.parse).catch(unreadable) || emptyNote();
    if (last.text === text) return note;
    const before = isImported(text) ? null : await read(JSON.parse(last.text), secret).catch(unreadable);
    return before ? afterOlderTab(note, noteParts(before), noteParts(notes), notes, isLive) : emptyNote();
  }
  let questions = emptyNote();
  async function askAbout(isLive) {
    const own = form, secret = passphrase, text = storedText('vault'), { data, notes } = cache;
    if (JSON.parse(text)?.data !== data) return;
    // Without the code for decrypting nothing is asked now. The next opening or change asks.
    const note = await openQuestions(text, notes, secret, isLive).catch(() => null);
    if (!note) return;
    const last = readLast('vault')?.text === text ? null : await sealNote(text, note, secret);
    if (form !== own || own.ended || storedText('vault') !== text) return;
    if (last) writeLast('vault', last);
    box.show(questions = note);
  }
  const box = questionBox(host, {
    nameOf: id => noteParts(cache.notes).find(part => part.id === id)?.name,
    async answer(ids, choice) {
      const own = form, secret = passphrase, text = storedText('vault');
      let problem = '';
      if (choice === 'add') problem = await change(notes => [...notes, ...questions.missing.filter(({ id }) => ids.includes(id)).map(({ item }) => item)]);
      else if (choice === 'delete') problem = await change(notes => noteParts(notes).filter(({ id }) => !ids.includes(id)).map(({ item }) => item));
      else {
        const last = await sealNote(text, choice === 'drop' ? withoutMissing(questions, ids) : withoutBack(questions, ids), secret);
        if (storedText('vault') === text) writeLast('vault', last);
      }
      if (form !== own) return;
      own.show();
      host.querySelector('[role=status]').textContent = problem && 'The change was not stored. ' + problem;
      await askAbout(true);
    },
  });
  // The notes that are stored now, or null when the vault is gone. While a text is being decrypted, another tab or this one can store a newer one.
  async function newest(secret) {
    for (let sealed = vault(); sealed; sealed = vault()) {
      const notes = await read(sealed, secret);
      if (vault()?.data === sealed.data) return { data: sealed.data, notes };
    }
    return null;
  }
  // Applies a change to the newest notes, which another tab can have stored. Returns '' or what went wrong.
  async function change(edit, secret = passphrase) {
    let problem = '';
    const stored = await changeStored('vault', null, async sealed => {
      problem = '';
      if (!sealed) { problem = 'The vault was erased in another tab.'; return undefined; }
      let next, result;
      try {
        const text = storedText('vault'), notes = await read(sealed, secret);
        next = edit(notes);
        result = next && await encryptText(JSON.stringify(next), secret);
        if (result) {
          const note = afterOwnChange(await openQuestions(text, notes, secret, true), noteParts(notes), noteParts(next)), after = JSON.stringify(result);
          lastNotes.clear();
          lastNotes.set(after, await sealNote(after, note, secret));
        }
      } catch (error) { problem = explain(error, 'The vault has another passphrase now.'); }
      if (!result) return undefined;
      if (secret === passphrase) made = { data: result.data, notes: next };
      return result;
    });
    // The list shows only what is stored.
    const shown = stored && !problem && await newest(secret).catch(() => null);
    if (shown && secret === passphrase && !form?.ended) { cache = shown; if (form) void askAbout(true); }
    return problem || (stored ? '' : saveProblem());
  }
  // A half-typed note is kept in the vault as well, marked with `draft`, and is back in the form after unlocking.
  const unsaved = () => Boolean(form) && JSON.stringify(form.typed()) !== form.stored;
  // Returns '' or why the text could not be stored.
  async function keepTyped() {
    if (!form || !unsaved()) return '';
    const own = form, typed = own.typed(), secret = passphrase, { id } = own, filled = Boolean(typed.title.trim() || typed.body.trim());
    const problem = await change(notes => {
      const others = notes.filter(note => note.draft !== id);
      if (filled) return [...others, { ...typed, draft: id }];
      return others.length < notes.length ? others : undefined;
    }, secret);
    if (!problem) { own.stored = JSON.stringify(typed); own.kept = true; }
    // The page keeps the text of a tool that the user has left, encrypted like the vault.
    else if (closed && filled && !own.ended) leaveUnstored('vault', await encryptText(JSON.stringify({ ...typed, draft: id }), secret));
    return filled ? problem : '';
  }
  const keepLast = () => notesLeaving = notesLeaving.then(keepTyped, keepTyped);
  async function takeUnstored(secret) {
    try { return unstored.has('vault') ? JSON.parse(await decryptText(unstored.get('vault'), secret)) : null; }
    catch (error) { if (loadProblem(error)) throw error; return null; } // It is of another vault.
  }
  const onHidden = () => { if (document.visibilityState === 'hidden') void keepLast(); };
  document.addEventListener('visibilitychange', onHidden);
  const endAsking = askBeforeLeaving(() => closed || unsaved());
  async function lock(message) {
    if (form && !form.ended && unsaved()) {
      const own = form, panel = host.firstElementChild;
      const focused = host.contains(document.activeElement);
      host.innerHTML = '<div class="widget-panel" tabindex="-1" style="outline:none"><p role="status">Locking the vault…</p></div>';
      if (focused) host.firstElementChild.focus({ preventScroll: true }); // until the field for the passphrase is there
      const problem = await keepLast();
      if (form !== own) return;
      if (problem) {
        const kept = host.contains(document.activeElement);
        host.replaceChildren(panel);
        if (kept) host.querySelector('[data-lock]').focus();
        if (!own.ended) host.querySelector('[role=status]').textContent = `The vault is still open, because the half-typed note could not be stored. ${problem} Copy or delete your text, then lock the vault.`;
        return;
      }
    }
    form = null;
    passphrase = '';
    cache = made = null;
    showLocked(message);
  }
  // `typed` stays in the field when the passphrase is not the reason.
  function showLocked(message = '', typed = '') {
    view++;
    const focused = host.contains(document.activeElement);
    const exists = Boolean(vault());
    host.innerHTML = exists
      ? `<div class="widget-panel" data-locked><p>Vault locked. Unlock with your passphrase.</p><div class="widget-controls"><input type="password" data-pass placeholder="Passphrase" aria-label="Vault passphrase"><button type="button" class="button primary-button" data-unlock>Unlock</button><button type="button" class="button secondary-button" data-forget>Forget vault</button></div><p role="status">${esc(message)}</p></div>`
      : `<div class="widget-panel" data-empty><p>Create a vault with a passphrase of at least 8 characters. Notes are encrypted with AES-GCM and stored only in this browser. The passphrase is never saved, and losing it loses the notes.</p><div class="widget-controls"><input type="password" data-pass placeholder="Passphrase" aria-label="Vault passphrase"><button type="button" class="button primary-button" data-create>Create vault</button></div><p role="status">${esc(message)}</p></div>`;
    host.querySelector('[data-pass]').value = typed;
    if (focused) host.querySelector('[data-pass]').focus();
    addOnEnter(host.querySelector('[data-create], [data-unlock]'), [host.querySelector('[data-pass]')]);
    host.querySelector('[data-create]')?.addEventListener('click', async event => {
      const value = host.querySelector('[data-pass]').value, own = view;
      if (value.length < 8) { showLocked('Use at least 8 characters.'); return; }
      holdButton(event.currentTarget);
      let taken = false, stored = false, problem = '';
      creating = true;
      try { stored = await changeStored('vault', null, async sealed => { taken = Boolean(sealed); return taken ? undefined : encryptText('[]', value); }); }
      catch (error) { problem = loadProblem(error) || reasonOf(error); }
      creating = false;
      if (closed || own !== view) return;
      if (problem) showLocked('The vault was not created. ' + problem, value);
      else if (taken) showLocked('A vault was created in another tab.');
      else if (stored) await unlock(value);
      else showLocked('The vault was not created. ' + saveProblem());
    });
    host.querySelector('[data-unlock]')?.addEventListener('click', event => { holdButton(event.currentTarget); void unlock(host.querySelector('[data-pass]').value); });
    host.querySelector('[data-forget]')?.addEventListener('click', () => {
      if (!confirm('Delete the vault with all its notes? They cannot be recovered.')) return;
      const erased = save('vault', null);
      if (erased) unstored.delete('vault');
      showLocked(erased ? 'Vault erased.' : 'The vault was not erased. ' + saveProblem());
    });
  }
  async function unlock(value) {
    const own = view;
    await Promise.allSettled([notesLeaving]);
    try {
      const left = vault() && await takeUnstored(value), found = await newest(value);
      if (closed || own !== view) return;
      if (!found) { showLocked(); return; }
      passphrase = value;
      cache = found;
      showOpen(left);
    } catch (error) { if (!closed && own === view) showLocked(explain(error, 'Wrong passphrase.'), loadProblem(error) && value); }
  }
  // `left` is a half-typed note that could not be stored when the tool was left.
  function showOpen(left) {
    view++;
    const focused = host.contains(document.activeElement);
    host.innerHTML = `<div class="widget-panel" data-open><div class="widget-controls"><input data-title placeholder="Note title" aria-label="Note title"><button type="button" class="button primary-button" data-add>Add note</button><button type="button" class="button secondary-button" data-lock>Lock vault</button></div><textarea data-body rows="3" placeholder="Note body" aria-label="Note body"></textarea><p role="status"></p><div data-list></div></div>`;
    const title = host.querySelector('[data-title]'), body = host.querySelector('[data-body]'), list = host.querySelector('[data-list]');
    const status = host.querySelector('[role=status]'), add = host.querySelector('[data-add]');
    if (focused) title.focus();
    const fill = draft => {
      title.value = draft?.title || '';
      body.value = draft?.body || '';
      form.id = draft?.draft || newId();
      form.stored = JSON.stringify(form.typed());
    };
    form = { typed: () => ({ title: title.value, body: body.value }) };
    let shown = [];
    form.show = () => {
      // Another tab has added or emptied the half-typed note that this form shows.
      if (form.kept && !cache.notes.some(note => note.draft === form.id) && !unsaved()) fill(null);
      form.kept = cache.notes.some(note => note.draft === form.id);
      shown = cache.notes.filter(note => note.draft !== form.id);
      showRows(list, shown.map((note, index) => `<div class="snippet-row"><strong>${esc(note.title)}</strong>${note.draft ? ' <small>not added yet</small>' : ''}<p>${esc(note.body)}</p><span><button type="button" class="text-button" data-copy="${index}" aria-label="Copy ${rowName(note.title)}">Copy</button> <button type="button" class="text-button" data-del="${index}" aria-label="Delete ${rowName(note.title)}">Delete</button></span></div>`).join('') || '<p class="muted">No notes yet.</p>');
    };
    // The vault is gone, but the note that is being written stays readable.
    form.end = message => {
      if (!unsaved()) { form = null; lock(message); return; }
      form.ended = true;
      cache = { data: null, notes: [] };
      list.replaceChildren();
      add.disabled = true;
      status.textContent = message + ' Copy your text before you lock the vault.';
    };
    fill(left || cache.notes.find(note => note.draft));
    if (left) { form.stored = ''; unstored.delete('vault'); void keepLast(); }
    form.show();
    void askAbout(false);
    addOnEnter(add, [title], [body]);
    add.addEventListener('click', async () => {
      if (!body.value.trim()) { status.textContent = 'Write a note first.'; return; }
      const own = form, { id } = own, typed = own.typed(), note = { title: typed.title.trim() || 'Untitled', body: typed.body };
      const release = holdButton(add);
      const problem = await change(notes => [...notes.filter(other => other.draft !== id), note]);
      if (form !== own) return;
      release();
      if (problem) { status.textContent = 'The note was not added. ' + problem; return; }
      status.textContent = '';
      // What was typed while the note was being stored stays.
      if (JSON.stringify(own.typed()) === JSON.stringify(typed)) fill(null);
      else { own.id = newId(); own.stored = JSON.stringify({ title: '', body: '' }); }
      own.show();
    });
    host.querySelector('[data-lock]').addEventListener('click', () => lock());
    list.addEventListener('click', async event => {
      const { copy, del } = event.target.closest('button')?.dataset || {};
      if (copy) { void copyAndSay(shown[copy].body, text => { status.textContent = text; }); return; }
      if (!del) return;
      const own = form, note = shown[del], place = cache.notes.indexOf(note);
      if (!mayDelete('note', note.title)) return;
      holdButton(event.target);
      const problem = await change(notes => withoutEntry(notes, note, place));
      if (form !== own) return;
      own.show();
      status.textContent = problem && 'The note was not deleted. ' + problem;
    });
  }
  // Another tab, or another pane of this page, has changed the vault.
  const endWatch = watchStored('vault', async () => {
    const sealed = vault();
    if (creating) return;
    if (!form) { if (Boolean(sealed) !== Boolean(host.querySelector('[data-locked]'))) showLocked(); return; }
    if (sealed && sealed.data === cache?.data) return;
    if (!sealed) { form.end('The vault was erased in another tab.'); return; }
    const own = form;
    try {
      const found = await newest(passphrase);
      if (form !== own || !found) return;
      cache = found;
      own.show();
      await askAbout(true);
    }
    catch (error) { if (form === own) own.end(explain(error, 'The vault has another passphrase now.')); }
  });
  const endAnswers = watchLast('vault', () => { if (form && !form.ended) void askAbout(true); });
  showLocked();
  return () => {
    closed = true;
    notesLeaving = Promise.allSettled([notesLeaving, keepTyped().finally(endAsking)]); // encrypting takes a moment
    form = null;
    passphrase = '';
    cache = made = null;
    endWatch();
    endAnswers();
    document.removeEventListener('visibilitychange', onHidden);
  };
}
function mountFontSpecimen(host) {
  const sample = 'The quick brown fox jumps over the lazy dog';
  host.innerHTML = `<div class="widget-panel"><div class="widget-controls"><label>Font file <input type="file" data-file accept=".ttf,.otf,.woff,.woff2,font/*"></label><textarea data-text rows="2" aria-label="Preview text" style="flex:1;min-width:180px">${sample}</textarea><label>Size <input type="range" data-size min="12" max="120" value="42"></label><button type="button" class="button secondary-button" data-download>Download specimen PNG</button></div><div data-preview role="textbox" aria-multiline="true" aria-label="Specimen, editable" contenteditable="true" spellcheck="false" style="font-size:42px;line-height:1.3;padding:16px 0;white-space:pre-wrap;overflow-wrap:anywhere">${sample}</div><p role="status">Load a font file to preview it, edit the preview text directly, and download a PNG specimen.</p></div>`;
  const preview = host.querySelector('[data-preview]');
  const text = host.querySelector('[data-text]');
  const size = host.querySelector('[data-size]');
  const status = host.querySelector('[role=status]');
  const say = message => { status.textContent = oneStop(message); };
  // Pasted text comes without its own fonts and colors.
  try { preview.contentEditable = 'plaintext-only'; } catch { /* Stays an ordinary editable box. */ }
  text.addEventListener('input', () => { preview.textContent = text.value; });
  // The browser adds a line break at the end, so that the cursor can stand on an empty last line.
  preview.addEventListener('input', () => { text.value = preview.innerText.replace(/\n$/, ''); });
  size.addEventListener('input', () => { preview.style.fontSize = size.value + 'px'; });
  let face = null;
  const open = fileOpener(async file => {
    try { return await new FontFace('specimen-font', await file.arrayBuffer()).load(); } catch { throw new Error('Could not load that font file.'); }
  }, say);
  onFiles(host.querySelector('[data-file]'), async ([file]) => {
    const loaded = await open(file);
    if (!loaded) return;
    // Characters that a font lacks must not come from the one before it.
    if (face) document.fonts.delete(face);
    face = loaded;
    document.fonts.add(face);
    preview.style.fontFamily = 'specimen-font, sans-serif';
    say('Loaded ' + file.name);
  }, { keep: true });
  host.querySelector('[data-download]').addEventListener('click', async () => {
    const fontSize = Number(size.value), font = `${fontSize}px ${getComputedStyle(preview).fontFamily}`;
    try {
      const { wrapLines } = await import('./shared/text-lines.js');
      const measure = canvasOf(1, 1).getContext('2d');
      measure.font = font;
      const lines = wrapLines(text.value.trimEnd(), 1120, part => measure.measureText(part).width);
      const canvas = Object.assign(document.createElement('canvas'), { width: 1200, height: Math.max(120, (lines.length + 1) * (fontSize + 14)) });
      if (!canvasWorks(canvas)) throw new Error('This text is too long for one picture. Shorten it or choose a smaller size.');
      const ctx = canvas.getContext('2d');
      ctx.font = font;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#111111';
      ctx.textBaseline = 'top';
      lines.forEach((entry, i) => ctx.fillText(entry, 40, 20 + i * (fontSize + 14)));
      downloadFile(await imageBlob(canvas), 'font-specimen.png');
    } catch (error) { say(loadProblem(error) || reasonOf(error)); }
  });
  return () => { open.close(); if (face) document.fonts.delete(face); };
}
function mountClipboardManager(host) {
  const key = 'clipboard-history';
  const limit = 20;
  const blobToDataUrl = blob => new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsDataURL(blob); });
  host.innerHTML = `<div class="widget-panel"><div class="widget-controls"><button type="button" class="button primary-button" data-capture>Capture clipboard</button><button type="button" class="button secondary-button" data-clear>Clear history</button></div><p role="status">The newest ${limit} captures are stored, only in this browser. Images over 200 KB are skipped.</p><div data-list></div></div>`;
  const list = host.querySelector('[data-list]'), status = host.querySelector('[role=status]');
  const say = text => { status.textContent = oneStop(text); }, kept = storeTeller(status);
  let shown = [];
  function render() {
    shown = load(key, []);
    showRows(list, shown.map((entry, index) => `<div class="snippet-row">${entry.image ? `<img src="${esc(entry.image)}" alt="Clipboard image" style="max-width:100%;border-radius:8px">` : `<p>${esc(entry.text)}</p>`}<span><button type="button" class="text-button" data-copy="${index}" aria-label="Copy ${entry.image ? `image ${index + 1}` : rowName(entry.text)}">Copy${entry.image ? ' image' : ''}</button> <button type="button" class="text-button" data-del="${index}" aria-label="Delete ${entry.image ? `image ${index + 1}` : rowName(entry.text)}">Delete</button></span></div>`).join('') || '<p class="muted">Nothing captured yet.</p>');
  }
  host.querySelector('[data-capture]').addEventListener('click', async () => {
    try {
      const added = [];
      let skipped = 0;
      for (const item of await navigator.clipboard.read()) {
        const imageType = item.types.find(type => type.startsWith('image/'));
        if (imageType) {
          const blob = await item.getType(imageType);
          if (blob.size <= 200 * 1024) added.unshift({ image: await blobToDataUrl(blob) }); else skipped++;
        } else if (item.types.includes('text/plain')) added.unshift({ text: await (await item.getType('text/plain')).text() });
      }
      if (!added.length) say(skipped ? 'The image is larger than 200 KB and was skipped.' : 'The clipboard holds no text or image.');
      else if (kept(changeStored(key, [], entries => [...added, ...entries].slice(0, limit)), 'The capture was not kept.')) say('Captured.');
    } catch { say(whyUnavailable(navigator.clipboard?.read ? 'Clipboard read was denied. Click the page first, then capture.' : 'This browser does not let a page read the clipboard.')); }
  });
  host.querySelector('[data-clear]').addEventListener('click', () => {
    if (shown.length && !confirm('Delete all captured entries? This cannot be undone.')) return;
    kept(changeStored(key, [], () => []), 'The history was not cleared.');
  });
  list.addEventListener('click', async event => {
    const { copy, del } = event.target.closest('button')?.dataset || {};
    if (del) {
      const entry = shown[del];
      if (mayDelete('entry', entry.image ? `image ${Number(del) + 1}` : entry.text)) kept(changeStored(key, [], entries => withoutEntry(entries, entry, del)), 'The entry was not deleted.');
      return;
    }
    if (!copy) return;
    const entry = shown[copy];
    if (!entry.image) { await copyAndSay(entry.text, say); return; }
    try {
      const blob = await (await fetch(entry.image)).blob();
      await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
      say('Copied.');
    } catch { say(whyUnavailable('The browser did not allow copying this image.')); }
  });
  render();
  return watchStored(key, render);
}
function mountSnippets(host) {
  const key = 'snippets';
  host.innerHTML = `<div class="widget-panel"><div class="widget-controls"><input data-name placeholder="Snippet name" aria-label="Snippet name"><button type="button" class="button primary-button" data-add>Save snippet</button></div><textarea data-body rows="4" placeholder="Snippet text" aria-label="Snippet body"></textarea><p role="status"></p><div data-list></div></div>`;
  const name = host.querySelector('[data-name]'), body = host.querySelector('[data-body]');
  const list = host.querySelector('[data-list]'), status = host.querySelector('[role=status]');
  const draft = keepDraft(key, { name, body }), kept = storeTeller(status);
  let shown = [];
  const render = () => {
    shown = load(key, []);
    showRows(list, shown.map((snippet, index) => `<div class="snippet-row"><strong>${esc(snippet.name)}</strong><p>${esc(snippet.body)}</p><span><button type="button" class="text-button" data-copy="${index}" aria-label="Copy ${rowName(snippet.name)}">Copy</button> <button type="button" class="text-button" data-del="${index}" aria-label="Delete ${rowName(snippet.name)}">Delete</button></span></div>`).join('') || '<p class="muted">No snippets yet.</p>');
  };
  addOnEnter(host.querySelector('[data-add]'), [name], [body]);
  host.querySelector('[data-add]').addEventListener('click', () => {
    const snippet = { name: name.value.trim(), body: body.value };
    if (!snippet.name || !snippet.body.trim()) { status.textContent = 'Enter a name and a text.'; return; }
    // Keep the typed text when it could not be stored.
    if (!kept(changeStored(key, [], snippets => [...snippets, snippet]), 'The snippet was not saved.')) return;
    name.value = body.value = '';
    draft.clear();
    status.textContent = '';
  });
  list.addEventListener('click', event => {
    const { copy, del } = event.target.closest('button')?.dataset || {};
    if (copy) void copyAndSay(shown[copy].body, text => { status.textContent = text; });
    else if (del) {
      const snippet = shown[del];
      if (mayDelete('snippet', snippet.name)) kept(changeStored(key, [], snippets => withoutEntry(snippets, snippet, del)), 'The snippet was not deleted.');
    }
  });
  render();
  const endWatch = watchStored(key, render);
  return () => { draft.close(); endWatch(); };
}
function mountHabitTracker(host) {
  const key = 'habits', dayBack = (count, date = new Date()) => localDate(new Date(date.getFullYear(), date.getMonth(), date.getDate() - count, 12));
  host.innerHTML = '<div class="widget-panel"><div class="widget-controls"><input data-name placeholder="New habit" aria-label="New habit"><button type="button" class="button primary-button" data-add>Add habit</button></div><p role="status"></p><div data-list></div></div>';
  const name = host.querySelector('[data-name]'), list = host.querySelector('[data-list]'), status = host.querySelector('[role=status]');
  const draft = keepDraft('habit-tracker', { name });
  const ticksOf = (data, id) => new Set(data.checks && Object.hasOwn(data.checks, id) ? data.checks[id] : []);
  const change = edit => {
    status.textContent = changeStored(key, {}, data => edit({ ...data, list: data.list || [], checks: data.checks || {} })) ? '' : 'The change was not stored. ' + saveProblem();
    return !status.textContent;
  };
  // Days in a row up to today, or up to yesterday while today is not ticked yet.
  const streakOf = done => {
    const last = done.has(dayBack(0)) ? 0 : 1;
    let days = 0;
    while (done.has(dayBack(last + days))) days++;
    return days;
  };
  let drawn = '', shown = [];
  const render = () => {
    const data = load(key, {}), days = Array.from({ length: 14 }, (_, i) => dayBack(13 - i));
    drawn = dayBack(0);
    shown = data.list || [];
    showRows(list, shown.map((habit, index) => {
      const done = ticksOf(data, habit.id);
      return `<div class="snippet-row"><strong>${esc(habit.name)}</strong> <small>streak ${streakOf(done)}</small><div class="habit-days">${days.map(day => `<button type="button" data-day="${day}" data-habit="${esc(habit.id)}" class="${done.has(day) ? 'done' : ''}" title="${esc(habit.name)}, ${day}" aria-label="${esc(habit.name)}, ${day}" aria-pressed="${done.has(day)}">${day.slice(8)}</button>`).join('')}</div><button type="button" class="text-button" data-del="${index}" aria-label="Delete ${rowName(habit.name)}">Delete</button></div>`;
    }).join('') || '<p class="muted">No habits yet.</p>');
  };
  // The page can stay open over midnight.
  const newDay = () => { if (drawn !== dayBack(0)) render(); };
  const timer = setInterval(newDay, 10000);
  document.addEventListener('visibilitychange', newDay);
  addEventListener('focus', newDay);
  addOnEnter(host.querySelector('[data-add]'), [name]);
  host.querySelector('[data-add]').addEventListener('click', () => {
    if (!name.value.trim()) { status.textContent = 'Enter a name for the habit.'; return; }
    const habit = { id: 'h' + newId(), name: name.value.trim() };
    if (!change(data => ({ ...data, list: [...data.list, habit] }))) return;
    name.value = '';
    draft.clear();
  });
  list.addEventListener('click', event => {
    const { day, habit: id, del } = event.target.closest('button')?.dataset || {};
    if (day) {
      const tick = event.target.getAttribute('aria-pressed') !== 'true';
      change(data => {
        const done = ticksOf(data, id);
        if (tick) done.add(day); else done.delete(day);
        return { ...data, checks: { ...data.checks, [id]: [...done] } };
      });
    } else if (del) {
      const habit = shown[del];
      if (!confirm(`Delete “${habit.name}” with all its ticked days? This cannot be undone.`)) return;
      change(data => {
        const { [habit.id]: _, ...checks } = data.checks;
        return { ...data, list: data.list.filter(({ id: other }) => other !== habit.id), checks };
      });
    }
  });
  render();
  const endWatch = watchStored(key, render);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', newDay);
    removeEventListener('focus', newDay);
    draft.close();
    endWatch();
  };
}
function mountBudgetTracker(host) {
  const key = 'budget', newest = 30;
  host.innerHTML = '<div class="widget-panel"><div class="widget-controls"><input data-label placeholder="Label" aria-label="Label"><input data-amount type="number" min="0" step="0.01" placeholder="Amount" aria-label="Amount" style="width:110px"><select data-kind aria-label="Kind"><option value="out">Expense</option><option value="in">Income</option></select><button type="button" class="button primary-button" data-add>Add</button></div><p data-totals></p><p role="status"></p><div data-list></div><button type="button" class="button secondary-button" data-older hidden></button></div>';
  const label = host.querySelector('[data-label]'), amount = host.querySelector('[data-amount]'), kind = host.querySelector('[data-kind]');
  const list = host.querySelector('[data-list]'), status = host.querySelector('[role=status]'), older = host.querySelector('[data-older]');
  const draft = keepDraft('budget-tracker', { label, amount, kind }), kept = storeTeller(status);
  // Whole cents, because sums of fractions are a little off.
  const cents = value => Math.round(value * 100), money = value => (value / 100).toFixed(2);
  let shown = [], all = false;
  const render = () => {
    const entries = load(key, []);
    const total = income => entries.filter(entry => (entry.kind === 'in') === income).reduce((sum, entry) => sum + cents(entry.amount), 0);
    host.querySelector('[data-totals]').innerHTML = `Income ${money(total(true))} · Expenses ${money(total(false))} · Balance <strong>${money(total(true) - total(false))}</strong>`;
    shown = entries.map((entry, index) => ({ entry, index })).reverse();
    const hidden = Math.max(0, shown.length - newest);
    older.hidden = !hidden;
    older.textContent = all ? `Show only the newest ${newest}` : `Show ${hidden} older ${hidden === 1 ? 'entry' : 'entries'}`;
    showRows(list, shown.slice(0, all ? undefined : newest).map(({ entry }, index) => `<div class="snippet-row"><span>${entry.kind === 'in' ? '+' : '−'}${money(cents(entry.amount))}</span> <strong>${esc(entry.label)}</strong> <small>${esc(entry.date)}</small> <button type="button" class="text-button" data-del="${index}" aria-label="Delete ${rowName(entry.label)}, ${esc(entry.date)}">Delete</button></div>`).join('') || '<p class="muted">No entries yet.</p>');
  };
  older.addEventListener('click', () => { all = !all; render(); });
  addOnEnter(host.querySelector('[data-add]'), [label, amount]);
  host.querySelector('[data-add]').addEventListener('click', () => {
    const entry = { id: Date.now(), label: label.value.trim(), amount: cents(Number(amount.value)) / 100, kind: kind.value, date: localDate() };
    if (!entry.label || !Number.isFinite(entry.amount) || entry.amount <= 0) { status.textContent = 'Enter a label and an amount above 0.'; return; }
    if (!kept(changeStored(key, [], entries => [...entries, entry]), 'The entry was not added.')) return;
    label.value = amount.value = '';
    kind.value = 'out';
    draft.clear();
    status.textContent = '';
  });
  list.addEventListener('click', event => {
    const { del } = event.target.closest('button')?.dataset || {};
    if (!del) return;
    const { entry, index } = shown[del];
    if (mayDelete('entry', entry.label)) kept(changeStored(key, [], entries => withoutEntry(entries, entry, index)), 'The entry was not deleted.');
  });
  render();
  const endWatch = watchStored(key, render);
  return () => { draft.close(); endWatch(); };
}
function mountNoiseMixer(host) {
  host.innerHTML = `<div class="widget-panel"><div data-channels>${[['white', 'White noise'], ['pink', 'Pink noise'], ['brown', 'Brown noise'], ['rain', 'Rain']].map(([id, label]) => `<label class="noise-row">${label} <input type="range" data-channel="${id}" min="0" max="100" value="${id === 'pink' ? 40 : 0}"></label>`).join('')}</div><div class="widget-controls"><button type="button" class="button primary-button" data-toggle>Start</button></div><p role="status">Generated locally with Web Audio. No audio files.</p></div>`;
  const toggle = host.querySelector('[data-toggle]');
  let ctx = null, nodes = [];
  const loudness = slider => Number(slider.value) / 100 * 0.4;
  // Two seconds that are repeated. The noise goes on for a moment after its end, and this is blended into the start.
  const bufferFor = kind => {
    const length = ctx.sampleRate * 2, blend = Math.round(ctx.sampleRate / 10), noise = new Float32Array(length + blend);
    if (kind === 'brown') {
      let last = 0;
      for (let i = 0; i < noise.length; i++) { const white = Math.random() * 2 - 1; last = (last + 0.02 * white) / 1.02; noise[i] = last * 3.5; }
    } else if (kind === 'pink') {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < noise.length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        noise[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      }
    } else for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;
    for (let i = 0; i < blend; i++) {
      const angle = i / blend * Math.PI / 2;
      noise[i] = noise[i] * Math.sin(angle) + noise[length + i] * Math.cos(angle);
    }
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    buffer.copyToChannel(noise.subarray(0, length), 0);
    return buffer;
  };
  const stop = () => {
    nodes.forEach(node => { try { node.source.stop(); } catch { /* already stopped */ } });
    nodes = [];
    ctx?.close().catch(() => {});
    ctx = null;
    toggle.textContent = 'Start';
  };
  const sliders = [...host.querySelectorAll('[data-channel]')];
  const status = host.querySelector('[role=status]'), about = status.textContent;
  const say = () => { status.textContent = ctx && sliders.every(slider => Number(slider.value) === 0) ? 'All four are at 0. Raise a slider to hear something.' : about; };
  sliders.forEach((slider, i) => slider.addEventListener('input', () => { if (nodes[i]) nodes[i].gain.gain.value = loudness(slider); say(); }));
  toggle.addEventListener('click', () => {
    if (ctx) { stop(); say(); return; }
    ctx = new AudioContext();
    sliders.forEach(slider => {
      const kind = slider.dataset.channel;
      const source = ctx.createBufferSource();
      source.buffer = bufferFor(kind);
      source.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = loudness(slider);
      let head = source;
      if (kind === 'rain') {
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 900;
        source.connect(filter);
        head = filter;
      }
      head.connect(gain);
      gain.connect(ctx.destination);
      source.start();
      nodes.push({ source, gain });
    });
    toggle.textContent = 'Stop';
    say();
  });
  return stop;
}
const COPY_CSS = '<div class="widget-controls"><button class="button secondary-button" data-copy>Copy CSS</button></div>';
// The button [data-copy] copies the code shown below it.
function wireCopy(host) {
  host.querySelector('[data-copy]').addEventListener('click', () => copyAndSay(host.querySelector('[data-output]').textContent, text => { host.querySelector('[role=status]').textContent = text; }));
}
const EASINGS = [
  ['ease', '0.25,0.1,0.25,1'], ['linear', '0,0,1,1'], ['ease-in', '0.42,0,1,1'], ['ease-out', '0,0,0.58,1'], ['ease-in-out', '0.42,0,0.58,1'],
  ['ease-in-back', '0.36,0,0.66,-0.56'], ['ease-out-back', '0.34,1.56,0.64,1'], ['ease-in-out-back', '0.68,-0.6,0.32,1.6'],
];
function mountEasingEditor(host) {
  const names = ['First handle', 'Second handle'];
  // The buttons lie on the drawn handles and give them the keyboard. The pointer goes through to the drawing.
  const handle = i => `<button type="button" data-handle="${i}" style="position:absolute;width:26px;height:26px;min-width:0;min-height:0;margin:-13px 0 0 -13px;padding:0;border:0;border-radius:50%;background:transparent;pointer-events:none"></button>`;
  host.innerHTML = `<div class="widget-panel"><div style="position:relative;width:100%;max-width:560px"><canvas width="560" height="320" style="display:block;width:100%;height:auto;background:#1a1d1c;border:1px solid #333;border-radius:8px;touch-action:none" role="img" aria-label="Easing curve with its two handles"></canvas>${handle(0)}${handle(1)}</div><div class="widget-controls">${names.flatMap(name => [name + ' x', name + ' y']).map((name, i) => `<label>${name} <input type="number" data-value="${i}" ${i % 2 ? '' : 'min="0" max="1"'} step="0.01"></label>`).join('')}</div><div class="widget-controls"><label>Preset <select data-preset><option value="custom">Custom</option>${EASINGS.map(([name, value]) => `<option value="${value}">${name}</option>`).join('')}</select></label><button class="button secondary-button" data-copy>Copy cubic-bezier</button></div><pre class="text-output" data-output></pre><p role="status">Drag the two handles, move them with the arrow keys, or type their positions.</p></div>`;
  const canvas = host.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const output = host.querySelector('[data-output]');
  const status = host.querySelector('[role=status]');
  const preset = host.querySelector('[data-preset]');
  const hint = status.textContent, fields = [...host.querySelectorAll('[data-value]')], handles = [...host.querySelectorAll('[data-handle]')];
  preset.value = EASINGS[0][1];
  // x1, y1, x2, y2 as CSS has them. x is a time between 0 and 1. y can leave that range, which lets a motion overshoot.
  let points = [];
  const usePreset = () => { if (preset.value !== 'custom') points = preset.value.split(',').map(Number); };
  const text = value => value.toFixed(2).replace(/^-(0\.00)$/, '$1');
  const values = () => points.map(text);
  // The drawing shows the heights from `low` to `high`, at least from 0 to 1, between 40 pixels from its top and its bottom.
  const range = () => ({ low: Math.min(0, points[1], points[3]), high: Math.max(1, points[1], points[3]) });
  // While a handle is dragged, the range of the start stays, so that nothing moves away under the pointer. A handle that
  // leaves the drawing makes the range larger at that end, and then stays 12 pixels from the edge.
  let drag = null;
  const view = () => {
    if (!drag) return range();
    const { low, high } = drag.range, value = points[drag.index * 2 + 1], beyond = 28 / 240 * (high - low);
    return { low: value < low - beyond ? high - (high - value) / 268 * 240 : low, high: value > high + beyond ? low + (value - low) / 268 * 240 : high };
  };
  // Divided by the largest number first, because the difference of two huge ones is not a number any more.
  const rowOf = ({ low, high }) => {
    const unit = Math.max(1, -low, high);
    return value => 280 - (value / unit - low / unit) / (high / unit - low / unit) * 240;
  };
  const pointOf = (index, row) => [40 + points[index * 2] * 480, row(points[index * 2 + 1])];
  const line = (x, y, toX, toY) => { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(toX, toY); ctx.stroke(); };
  // `typed` is the field that is being typed in. It keeps its text.
  const draw = typed => {
    if (status.textContent !== hint) status.textContent = hint; // A message is about the curve before.
    const shown = view(), row = rowOf(shown), top = row(shown.high), bottom = row(shown.low);
    ctx.fillStyle = '#1a1d1c'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = 'rgba(255,255,255,.14)'; ctx.lineWidth = 1;
    for (let x = 40; x <= 520; x += 48) line(x, top, x, bottom);
    // About five lines across, a round number apart
    const rough = (shown.high - shown.low) / 5, ten = 10 ** Math.floor(Math.log10(rough)), step = ten * [1, 2, 5, 10].find(factor => factor * ten >= rough * 0.999);
    if (Number.isFinite(step)) for (let at = Math.ceil(shown.low / step); at * step <= shown.high; at++) line(40, row(at * step), 520, row(at * step));
    ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.font = '14px sans-serif'; ctx.textAlign = 'center';
    for (const [value, baseline] of [[0, 'top'], [1, 'bottom']]) {
      line(40, row(value), 520, row(value));
      ctx.textBaseline = baseline;
      ctx.fillText(String(value), 22, row(value));
    }
    const p0 = [40, row(0)], p3 = [520, row(1)], p1 = pointOf(0, row), p2 = pointOf(1, row);
    ctx.strokeStyle = 'rgba(255,255,255,.4)';
    line(...p0, ...p1); line(...p3, ...p2);
    ctx.strokeStyle = '#d3f578'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(...p0); ctx.bezierCurveTo(...p1, ...p2, ...p3); ctx.stroke();
    [p1, p2].forEach(([x, y], i) => {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#101512';
      ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
      Object.assign(handles[i].style, { left: x / canvas.width * 100 + '%', top: y / canvas.height * 100 + '%' });
      handles[i].setAttribute('aria-label', `${names[i]}: x ${values()[i * 2]}, y ${values()[i * 2 + 1]}. The arrow keys move it, with Shift in larger steps.`);
    });
    output.textContent = 'cubic-bezier(' + values().join(', ') + ')';
    fields.forEach((field, i) => { if (field !== typed) field.value = values()[i]; });
  };
  const within = value => Math.min(1, Math.max(0, value));
  const canvasPoint = event => {
    const rect = canvas.getBoundingClientRect();
    return [(event.clientX - rect.left) * canvas.width / rect.width, (event.clientY - rect.top) * canvas.height / rect.height];
  };
  canvas.addEventListener('pointerdown', event => {
    const [x, y] = canvasPoint(event), shown = range(), row = rowOf(shown);
    const index = [0, 1].find(i => { const [px, py] = pointOf(i, row); return Math.hypot(x - px, y - py) < 22; });
    if (index === undefined) return;
    const [px, py] = pointOf(index, row);
    drag = { index, range: shown, offset: [px - x, py - y] }; // The handle stays where it was taken.
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (!drag) return;
    const [x, y] = canvasPoint(event), { low, high } = drag.range;
    points[drag.index * 2] = within((x + drag.offset[0] - 40) / 480);
    points[drag.index * 2 + 1] = low + (280 - y - drag.offset[1]) / 240 * (high - low);
    preset.value = 'custom';
    draw();
  });
  for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, () => { if (drag) { drag = null; draw(); } });
  const MOVES = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [1, 1], ArrowDown: [1, -1] };
  handles.forEach((button, i) => button.addEventListener('keydown', event => {
    const move = MOVES[event.key];
    if (!move || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const [axis, way] = move, at = i * 2 + axis, next = Math.round((points[at] + way * (event.shiftKey ? 0.1 : 0.01)) * 100) / 100;
    points[at] = axis ? next : within(next);
    preset.value = 'custom';
    draw();
    status.textContent = `${names[i]}: x ${values()[i * 2]}, y ${values()[i * 2 + 1]}.`;
  }));
  preset.addEventListener('change', () => { usePreset(); draw(); });
  fields.forEach((field, i) => {
    field.addEventListener('input', () => {
      if (!field.value) return;
      points[i] = i % 2 ? Number(field.value) : within(Number(field.value));
      preset.value = 'custom';
      draw(field);
    });
    field.addEventListener('change', () => {
      status.textContent = i % 2 === 0 && within(Number(field.value)) !== Number(field.value) ? 'x stays between 0 and 1, because CSS allows no other value there.' : hint;
      field.value = values()[i];
    });
  });
  wireCopy(host);
  usePreset();
  draw();
  return () => {};
}
function mountBoxModel(host) {
  host.innerHTML = `<div class="widget-panel"><div class="widget-controls">
    <label>Margin <input type="range" data-margin min="0" max="60" value="16"></label>
    <label>Border <input type="range" data-border min="0" max="20" value="4"></label>
    <label>Padding <input type="range" data-padding min="0" max="60" value="18"></label>
    <label>Width <input type="range" data-width min="60" max="280" value="180"></label>
    <label>Height <input type="range" data-height min="40" max="200" value="90"></label></div>
    <div data-stage style="display:flex;justify-content:center;padding:24px;background:#141716;border-radius:8px;overflow:hidden">
      <div data-margin-box style="border:1px dashed #87d8d2"><div data-border-box style="background:#3d2f1e"><div data-padding-box style="background:#1d2b6b"><div data-content-box style="background:#d3f578;color:#101512;display:flex;align-items:center;justify-content:center;font-weight:700">Content</div></div></div></div>
    </div><pre class="text-output" data-output></pre></div>`;
  const query = selector => host.querySelector(selector);
  const render = () => {
    const margin = Number(query('[data-margin]').value), border = Number(query('[data-border]').value), padding = Number(query('[data-padding]').value);
    const width = Number(query('[data-width]').value), height = Number(query('[data-height]').value);
    query('[data-margin-box]').style.padding = margin + 'px';
    query('[data-border-box]').style.border = border + 'px solid #f2a65a';
    query('[data-padding-box]').style.padding = padding + 'px';
    const content = query('[data-content-box]');
    content.style.width = width + 'px'; content.style.height = height + 'px';
    query('[data-output]').textContent = `.box {\n  width: ${width}px;\n  height: ${height}px;\n  padding: ${padding}px;\n  border: ${border}px solid;\n  margin: ${margin}px;\n  box-sizing: content-box;\n}`;
  };
  host.querySelectorAll('input').forEach(input => input.addEventListener('input', render));
  render();
  return () => {};
}
function mountFlexPlayground(host) {
  // Boxes that ask for 30% of the container each: five of them need a second row, or share one. Heights and letter sizes
  // differ to show the alignment.
  const heights = [48, 84, 64, 100, 56], letters = [16, 34, 22, 44, 18];
  host.innerHTML = `<div class="widget-panel"><div class="widget-controls">
    <label>Direction <select data-direction><option>row</option><option>row-reverse</option><option>column</option><option>column-reverse</option></select></label>
    <label>Wrap <select data-wrap><option>nowrap</option><option selected>wrap</option><option>wrap-reverse</option></select></label>
    <label>Justify <select data-justify><option>flex-start</option><option>center</option><option>space-between</option><option>space-around</option><option>space-evenly</option><option>flex-end</option></select></label>
    <label>Align <select data-align><option>stretch</option><option>flex-start</option><option>center</option><option>flex-end</option><option>baseline</option></select></label>
    <label>Gap <input type="range" data-gap min="0" max="32" value="8"></label>
    <label>Boxes <input type="range" data-boxes min="1" max="12" value="5"></label></div>
    <div data-stage style="display:flex;background:#141716;border-radius:8px;padding:10px;min-height:130px;overflow:auto"></div>
    <p data-hint></p>
    ${COPY_CSS}<pre class="text-output" data-output></pre><p role="status"></p></div>`;
  const query = selector => host.querySelector(selector);
  const render = () => {
    const values = { direction: query('[data-direction]').value, wrap: query('[data-wrap]').value, justify: query('[data-justify]').value, align: query('[data-align]').value, gap: query('[data-gap]').value + 'px' };
    const stage = query('[data-stage]'), count = Number(query('[data-boxes]').value);
    if (stage.childElementCount !== count) stage.innerHTML = Array.from({ length: count }, (_, i) => `<div style="background:#6268d4;color:#fff;font-weight:700;text-align:center;flex:0 1 30%;min-width:44px;min-height:${heights[i % 5]}px;padding-top:6px;font-size:${letters[i % 5]}px;line-height:1.1;border-radius:8px">${i + 1}</div>`).join('');
    // A column needs a height, otherwise it grows with its boxes and never wraps.
    Object.assign(stage.style, { flexDirection: values.direction, flexWrap: values.wrap, justifyContent: values.justify, alignItems: values.align, gap: values.gap, height: values.direction.startsWith('column') ? '420px' : '' });
    query('[data-hint]').textContent = values.wrap === 'nowrap' && count > 3 ? 'Without wrapping, the boxes shrink until they fill the container, so Justify has no free space to share out. Choose wrap or fewer boxes to see it.' : '';
    query('[data-output]').textContent = `.container {\n  display: flex;\n  flex-direction: ${values.direction};\n  flex-wrap: ${values.wrap};\n  justify-content: ${values.justify};\n  align-items: ${values.align};\n  gap: ${values.gap};\n}`;
    query('[role=status]').textContent = '';
  };
  host.querySelectorAll('input, select').forEach(input => input.addEventListener('input', render));
  wireCopy(host);
  render();
  return () => {};
}
function mountGridPlayground(host) {
  host.innerHTML = `<div class="widget-panel"><div class="widget-controls">
    <label>Columns <input type="range" data-columns min="1" max="6" value="3"></label>
    <label>Gap <input type="range" data-gap min="0" max="32" value="8"></label>
    <label>Row min <input type="range" data-row min="30" max="140" value="64"></label></div>
    <div data-stage style="display:grid;background:#141716;border-radius:8px;padding:10px">${[1, 2, 3, 4, 5, 6].map(n => `<div style="background:#6268d4;color:#fff;font-weight:700;display:flex;align-items:center;justify-content:center;border-radius:8px">${n}</div>`).join('')}</div>
    ${COPY_CSS}<pre class="text-output" data-output></pre><p role="status"></p></div>`;
  const query = selector => host.querySelector(selector);
  const render = () => {
    const columns = query('[data-columns]').value, gap = query('[data-gap]').value, row = query('[data-row]').value;
    const stage = query('[data-stage]');
    stage.style.gridTemplateColumns = `repeat(${columns}, 1fr)`;
    stage.style.gap = gap + 'px';
    stage.style.gridAutoRows = row + 'px';
    query('[data-output]').textContent = `.container {\n  display: grid;\n  grid-template-columns: repeat(${columns}, 1fr);\n  gap: ${gap}px;\n  grid-auto-rows: ${row}px;\n}`;
    query('[role=status]').textContent = '';
  };
  host.querySelectorAll('input').forEach(input => input.addEventListener('input', render));
  wireCopy(host);
  render();
  return () => {};
}
function mountTapTempo(host) {
  host.innerHTML = `<div class="widget-panel"><div class="clock-face">— BPM</div><div class="widget-controls"><button class="button primary-button" data-start>Tap</button><button class="button secondary-button" data-reset>Reset</button></div><p role="status">Tap in rhythm. The average of recent taps sets the tempo.</p></div>`;
  const face = host.querySelector('.clock-face');
  const status = host.querySelector('[role=status]');
  const taps = tapCounter();
  host.querySelector('[data-start]').addEventListener('click', () => {
    const { count, bpm } = taps.tap(performance.now());
    if (bpm) {
      face.textContent = Math.round(bpm) + ' BPM';
      status.textContent = count + ' taps';
      playTone(880, 0.06);
    } else status.textContent = 'Tap again…';
  });
  host.querySelector('[data-reset]').addEventListener('click', () => { taps.clear(); face.textContent = '— BPM'; status.textContent = 'Reset.'; });
  return () => {};
}
function mountIntervalTimer(host, app) { return mountTimer(host, app, 'interval-timer', fillIntervalTimer); }
function fillIntervalTimer(host, alarm) {
  host.innerHTML = `<div class="widget-panel"><div class="widget-controls">
    <label>Work (s) <input type="number" data-work min="1" max="3600" step="any" value="20" style="width:80px"></label>
    <label>Rest (s) <input type="number" data-rest min="0" max="3600" step="any" value="10" style="width:80px"></label>
    <label>Rounds <input type="number" data-rounds min="1" max="50" value="3" style="width:64px"></label></div>
    <div class="clock-face">Ready</div>
    <div class="widget-controls"><button class="button primary-button" data-start>Start</button><button class="button secondary-button" data-pause>Pause</button><button class="button secondary-button" data-reset>Reset</button></div>
    <p role="status"></p><ol></ol></div>`;
  const query = selector => host.querySelector(selector);
  const face = query('.clock-face'), status = query('[role=status]');
  const bell = makeBell();
  let timer = null, startAt = 0, pausedAt = 0, phase = null, used = null; // `used` are the values of the session
  // An empty box counts as its first value. A rest of 0 is no rest.
  const number = name => {
    const { value, defaultValue, min } = query(`[data-${name}]`);
    return Math.max(Number(min), Number(value || defaultValue));
  };
  // Takes the values of the fields. A session that has begun stays in its round, in work or in rest. Gets and returns the
  // time that has passed in it, in milliseconds.
  const useFields = passed => {
    const before = used;
    used = { work: number('work'), rest: number('rest'), rounds: Math.floor(number('rounds')) };
    if (!passed) return 0;
    const cycle = before.work + before.rest, done = passed / 1000, round = Math.floor(done / cycle), within = done - round * cycle;
    const place = within < before.work ? Math.min(within, used.work - 0.01) : used.work + Math.max(0, Math.min(within - before.work, used.rest - 0.01));
    return (round * (used.work + used.rest) + place) * 1000;
  };
  const stop = () => { if (timer) clearInterval(timer); timer = null; bell.cancel(); };
  // Hands the tones of all phases that are still to come to the bell.
  const plan = () => {
    const { work, rest, rounds } = used, done = (performance.now() - startAt) / 1000, tones = [];
    for (let round = Math.max(0, Math.floor(done / (work + rest))); round < rounds && tones.length < 400; round++) {
      const from = round * (work + rest);
      tones.push([from, 880, 0.15]);
      if (round === rounds - 1) tones.push([from + work, 880, 0.3]); else if (rest) tones.push([from + work, 440, 0.15]);
    }
    bell.plan(tones.filter(([at]) => at > done).map(([at, frequency, length]) => ({ in: (at - done) * 1000, frequency, length })), tick);
  };
  const tick = () => {
    if (!timer) return;
    const { work, rest, rounds } = used;
    const elapsed = (performance.now() - startAt) / 1000;
    const cycle = work + rest;
    const total = rounds * cycle - rest;
    if (elapsed >= total) {
      // The last planned tone is just beginning, so it must not be cancelled.
      clearInterval(timer);
      timer = null;
      setTimeout(bell.check, 300);
      face.textContent = 'Done';
      status.textContent = 'All rounds complete.';
      phase = 'done';
      pausedAt = 0;
      alarm('all rounds complete.');
      return;
    }
    const round = Math.floor(elapsed / cycle) + 1;
    const within = elapsed % cycle;
    const isWork = within < work;
    const remaining = Math.ceil(isWork ? work - within : cycle - within);
    const current = isWork ? 'work' : 'rest';
    if (!phase) bell.ring(isWork ? 880 : 440, 0.15);
    phase = current;
    bell.check();
    face.textContent = `${isWork ? 'Work' : 'Rest'} ${remaining}s`;
    status.textContent = `Round ${round} of ${rounds}`;
  };
  query('[data-start]').addEventListener('click', () => {
    if (timer) return;
    for (const input of host.querySelectorAll('input')) {
      if (!input.reportValidity()) return;
      input.value ||= input.defaultValue;
    }
    bell.open();
    startAt = performance.now() - useFields(pausedAt);
    pausedAt = 0;
    phase = null;
    timer = setInterval(tick, 120);
    plan();
    tick();
  });
  // While a session runs, a number counts when it is complete.
  host.querySelectorAll('input').forEach(input => input.addEventListener('change', () => {
    if (!timer || !input.reportValidity()) return;
    input.value ||= input.defaultValue;
    const now = performance.now();
    startAt = now - useFields(now - startAt);
    plan();
    tick();
  }));
  query('[data-pause]').addEventListener('click', () => {
    if (timer) pausedAt = performance.now() - startAt;
    stop();
  });
  query('[data-reset]').addEventListener('click', () => { stop(); pausedAt = 0; phase = null; face.textContent = 'Ready'; status.textContent = ''; });
  return { running: () => Boolean(timer), close: () => { stop(); bell.close(); } };
}
function mountCountdownBoard(host) {
  // The same time of day a week from now
  const nextWeek = new Date();
  nextWeek.setDate(nextWeek.getDate() + 7);
  const defaultAt = localDateTime(nextWeek).slice(0, 16);
  host.innerHTML = `<div class="widget-panel"><div class="widget-controls"><input data-name value="Trip" aria-label="Event name"><input type="datetime-local" data-when value="${defaultAt}" aria-label="Event date and time"><button class="button primary-button" data-start>Add countdown</button></div><div data-list></div><p role="status"></p></div>`;
  const list = host.querySelector('[data-list]');
  const status = host.querySelector('[role=status]');
  const nameInput = host.querySelector('[data-name]'), whenInput = host.querySelector('[data-when]');
  const draft = keepDraft('countdown-board', { name: nameInput, when: whenInput }), kept = storeTeller(status);
  const empty = 'No countdowns yet. Add one above.';
  let items = [];
  const textOf = ({ name, at }) => {
    const remaining = new Date(at) - Date.now();
    return `${name} — ${Number.isNaN(remaining) ? 'the date cannot be read' : remaining > 0 ? shortTimeLeft(Date.now(), at) + ' left' : 'reached'}`;
  };
  // Changes only the texts, so that a button keeps the focus.
  const tick = () => list.querySelectorAll('span').forEach((text, index) => { const now = textOf(items[index]); if (text.textContent !== now) text.textContent = now; });
  const render = () => {
    items = load('countdowns', []);
    showRows(list, items.map((item, index) => {
      const row = document.createElement('div');
      row.className = 'widget-controls';
      const text = document.createElement('span');
      text.textContent = textOf(item);
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'button secondary-button'; remove.textContent = 'Remove';
      remove.setAttribute('aria-label', 'Remove ' + shortName(item.name));
      remove.addEventListener('click', () => {
        if (mayDelete('countdown', item.name)) kept(changeStored('countdowns', [], stored => withoutEntry(stored, item, index)), 'The countdown was not removed.');
      });
      row.append(text, remove);
      return row;
    }));
    if (!items.length) status.textContent = empty; else if (status.textContent === empty) status.textContent = '';
  };
  addOnEnter(host.querySelector('[data-start]'), [nameInput, whenInput]);
  host.querySelector('[data-start]').addEventListener('click', () => {
    const name = nameInput.value.trim() || 'Event';
    const when = whenInput.value;
    if (Number.isNaN(Date.parse(when))) { status.textContent = 'Choose a date and time.'; return; }
    const item = { name, at: new Date(when).toISOString() };
    if (!kept(changeStored('countdowns', [], stored => [...stored, item]), 'The countdown was not added.')) return;
    draft.clear();
    status.textContent = 'Added ' + name + '.';
  });
  const interval = setInterval(tick, 1000);
  render();
  const endWatch = watchStored('countdowns', render), endOlder = watchOlderTabs(host, 'countdowns', [], listParts(({ name }) => name));
  return () => { clearInterval(interval); draft.close(); endWatch(); endOlder(); };
}
// Browsers leave a key or cell that is partly visible where it is when it gets the focus. Clicks are left alone, because the strip must not move under the pointer.
function showFocused(strip) {
  strip.addEventListener('focusin', event => { if (event.target.matches(':focus-visible')) event.target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
}
function mountPiano(host) {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const keys = [];
  for (let midi = 60; midi <= 72; midi++) {
    const name = names[midi % 12] + (Math.floor(midi / 12) - 1);
    keys.push({ name, midi, black: name.includes('#'), freq: 440 * 2 ** ((midi - 69) / 12) });
  }
  host.innerHTML = `<div class="widget-panel"><div class="piano-keys" data-keys></div><div class="widget-controls"><button class="button secondary-button" data-record>Record notes</button><button class="button secondary-button" data-copy>Copy sequence</button></div><div class="clock-face" data-face>—</div><pre class="text-output" data-seq></pre><p role="status">Click keys to play.</p></div>`;
  const keysHost = host.querySelector('[data-keys]');
  const face = host.querySelector('[data-face]');
  const seq = host.querySelector('[data-seq]');
  const status = host.querySelector('[role=status]'), RECORDING = 'Recording… play keys.';
  let recording = false;
  const played = [];
  showFocused(keysHost);
  for (const key of keys) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = key.name;
    button.style.cssText = key.black ? 'height:84px;background:#222;color:#fff;border-radius:0 0 6px 6px;font-size:.65rem' : 'height:140px;background:#f4f1e6;color:#222;border-radius:0 0 6px 6px;font-size:.65rem';
    button.addEventListener('click', () => {
      playTone(key.freq, 0.5);
      face.textContent = `${key.name} · ${Math.round(key.freq)} Hz`;
      if (!recording) return;
      played.push(key.name);
      seq.textContent = played.join(' ');
      if (status.textContent !== RECORDING) status.textContent = RECORDING; // no longer "Copied."
    });
    keysHost.append(button);
  }
  host.querySelector('[data-record]').addEventListener('click', event => {
    recording = !recording;
    event.currentTarget.textContent = recording ? 'Stop recording' : 'Record notes';
    if (recording) { played.length = 0; seq.textContent = ''; status.textContent = RECORDING; }
    else status.textContent = played.length ? 'Recorded ' + played.length + ' notes.' : 'Nothing recorded.';
  });
  host.querySelector('[data-copy]').addEventListener('click', async () => {
    if (!seq.textContent) { status.textContent = 'Nothing to copy yet.'; return; }
    await copyAndSay(seq.textContent, text => { status.textContent = text; });
  });
  return () => {};
}
function mountSpeech(host) {
  host.innerHTML = `<div class="widget-panel"><textarea rows="4" aria-label="Text to read" style="width:100%">LocalKit reads this aloud with your browser voice. No audio leaves the device when the voice is a system voice.</textarea>
  <div class="widget-controls"><label>Voice <select data-voice></select></label><label>Rate <input type="range" data-rate min="0.5" max="2" step="0.1" value="1"></label><label>Pitch <input type="range" data-pitch min="0" max="2" step="0.1" value="1"></label>
  <button class="button primary-button" data-start>Speak</button><button class="button secondary-button" data-stop>Stop</button></div><p role="status"></p></div>`;
  const status = host.querySelector('[role=status]');
  const select = host.querySelector('[data-voice]');
  // Safari forgets a listener on this object when nothing holds the object itself.
  const speech = window.speechSynthesis, available = Boolean(speech);
  let voices = [], picked, current = null;
  // The list arrives late in some browsers and can change. A voice that the user has picked stays.
  const fillVoices = () => {
    if (!available) return;
    voices = speech.getVoices();
    const same = picked && voices.find(voice => voice.voiceURI === picked.voiceURI && voice.lang === picked.lang);
    const chosen = picked === null ? null : same || voiceFor(voices, navigator.language);
    select.replaceChildren(new Option(`Browser’s choice (${navigator.language})`, ''), ...voices.map((voice, index) => new Option(`${voice.name} (${voice.lang})`, String(index))));
    select.value = chosen ? String(voices.indexOf(chosen)) : '';
  };
  fillVoices();
  select.addEventListener('change', () => { picked = voices[select.value] || null; });
  if (available) speech.onvoiceschanged = fillVoices;
  if (!available) status.textContent = 'Speech synthesis is not available in this browser.';
  host.querySelector('[data-start]').addEventListener('click', () => {
    if (!available) return;
    current = null;
    speech.cancel();
    const text = host.querySelector('textarea').value;
    if (!text.trim()) { status.textContent = 'Enter a text to read.'; return; }
    const utterance = current = new SpeechSynthesisUtterance(text);
    const chosen = voices[select.value];
    if (chosen) utterance.voice = chosen;
    utterance.lang = (chosen?.lang || navigator.language).replaceAll('_', '-');
    utterance.rate = Number(host.querySelector('[data-rate]').value);
    utterance.pitch = Number(host.querySelector('[data-pitch]').value);
    // Stop and a new reading end this one with an error too, but then it is no longer the current one.
    utterance.onend = () => { if (utterance === current) status.textContent = 'Finished.'; };
    utterance.onerror = ({ error }) => { if (utterance === current) status.textContent = ['interrupted', 'canceled'].includes(error) ? 'Stopped.' : 'Speech failed in this browser.'; };
    speech.speak(utterance);
    status.textContent = 'Speaking…';
  });
  host.querySelector('[data-stop]').addEventListener('click', () => {
    if (!available) return;
    current = null;
    speech.cancel();
    status.textContent = 'Stopped.';
  });
  return () => { if (available) { current = null; speech.onvoiceschanged = null; speech.cancel(); } };
}
// Why a chosen file could not be read. `otherwise` is for one that the browser does not understand.
const whyUnread = async (file, otherwise) => !file.size ? `${file.name} is empty.` : await isGone(file) ? goneNote(file.name, { again: 'Choose' }) : otherwise;
const trimClock = seconds => {
  const total = Math.max(0, Math.round(seconds * 100) / 100);
  const minutes = Math.floor(total / 60);
  const rest = (total % 60).toFixed(2).replace(/0$/, '');
  return minutes ? `${minutes}:${total % 60 < 10 ? '0' : ''}${rest}` : `${rest}s`;
};
const SHORTEST_TRIM = 0.05; // seconds
function mountTrimWidget(host, kind) {
  const audio = kind === 'audio';
  host.innerHTML = `<div class="widget-panel">
    <div class="widget-controls"><label style="max-width:100%">Media file <input type="file" data-file accept="${audio ? SOUNDS : VIDEOS}" style="width:auto;max-width:100%"></label></div>
    ${audio ? '<canvas data-wave width="900" height="120" role="img" aria-label="Waveform of the sound with the chosen part" style="width:100%;height:auto;background:#1a1d1c;border:1px solid #333;border-radius:8px"></canvas>' : '<video data-preview controls playsinline style="width:100%;max-height:300px;background:#000"></video>'}
    ${audio ? '<audio data-preview controls style="width:100%"></audio>' : ''}
    <div class="widget-controls">
      <label style="flex:1 1 260px">Start <input type="range" data-start min="0" max="1" step="0.01" value="0" disabled style="width:100%"> <span data-start-label>0.0s</span></label>
      <label style="flex:1 1 260px">End <input type="range" data-end min="0" max="1" step="0.01" value="1" disabled style="width:100%"> <span data-end-label>0.0s</span></label>
    </div>
    <div class="widget-controls">
      <label>Start (s) <input type="number" data-start-time min="0" step="0.01" value="0" disabled></label>
      <label>End (s) <input type="number" data-end-time min="0" step="0.01" value="0" disabled></label>
      <button class="button secondary-button" data-seek-start disabled>Play selection</button>
      <button class="button primary-button" data-export disabled>Export trim</button>
      <button class="button secondary-button" data-stop hidden>Stop</button>
    </div>
    <p role="status">Choose a ${audio ? 'audio' : 'video'} file to preview and trim.</p><div data-output></div></div>`;
  const query = selector => host.querySelector(selector);
  const fileInput = query('[data-file]'), preview = query('[data-preview]'), status = query('[role=status]');
  const startInput = query('[data-start]'), endInput = query('[data-end]'), exportButton = query('[data-export]');
  const stopButton = query('[data-stop]');
  const startTime = query('[data-start-time]'), endTime = query('[data-end-time]');
  let file = null, duration = 0, objectUrl = null, peaks = null, exporting = false, controller = null;
  // The selection in seconds. The sliders and the fields show it. `duration` is 0 while no file is open.
  let start = 0, end = 0;
  const links = fileLinks(), result = fileOffer(links, query('[data-output]'));
  // A trim that is being made or offered belongs to the selection and the file it was begun with.
  const outdate = () => { result.clear(); controller?.abort(); };
  stopButton.addEventListener('click', () => controller?.abort());
  const showSelection = () => {
    for (const [slider, field, seconds] of [[startInput, startTime, start], [endInput, endTime, end]]) {
      slider.value = duration ? seconds / duration : Number(slider === endInput);
      slider.setAttribute('aria-valuetext', trimClock(seconds));
      field.value = Math.round(seconds * 1000) / 1000;
    }
    query('[data-start-label]').textContent = trimClock(start);
    query('[data-end-label]').textContent = `${trimClock(end)} (${trimClock(end - start)})`;
    drawWave();
  };
  // Moves one end. The other one gives way when they meet, and stays inside the file.
  const select = (which, seconds) => {
    const least = Math.min(SHORTEST_TRIM, duration), before = [start, end];
    if (which === 'start') {
      start = Math.min(duration - least, Math.max(0, seconds));
      end = Math.max(end, start + least);
    } else {
      end = Math.min(duration, Math.max(least, seconds));
      start = Math.min(start, end - least);
    }
    if (start !== before[0] || end !== before[1]) outdate();
    showSelection();
  };
  const showControls = () => {
    for (const control of [startInput, endInput, startTime, endTime, query('[data-seek-start]')]) control.disabled = !duration;
    exportButton.disabled = !duration || exporting;
  };
  const drawWave = () => {
    if (!audio) return;
    const canvas = query('[data-wave]');
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#101512';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!peaks) return;
    const barWidth = Math.max(1, canvas.width / peaks.length);
    peaks.forEach((peak, index) => {
      const at = index / peaks.length * duration;
      ctx.fillStyle = at >= start && at <= end ? '#d3f578' : '#5a625f';
      const height = Math.max(1, peak * (canvas.height - 12));
      ctx.fillRect(index * barWidth, (canvas.height - height) / 2, Math.max(1, barWidth - 0.5), height);
    });
  };
  startInput.addEventListener('input', () => select('start', startInput.value * duration));
  endInput.addEventListener('input', () => select('end', endInput.value * duration));
  // An empty field shows the time again.
  startTime.addEventListener('change', () => select('start', startTime.value ? Number(startTime.value) : start));
  endTime.addEventListener('change', () => select('end', endTime.value ? Number(endTime.value) : end));
  let playingSelection = false, timer = 0;
  const stopAtEnd = () => {
    clearTimeout(timer);
    if (!playingSelection || preview.paused) return;
    const left = (end - preview.currentTime) / preview.playbackRate;
    if (left <= 0) { playingSelection = false; preview.pause(); }
    // The browser reports the time four times a second only.
    else if (left < .3) timer = setTimeout(stopAtEnd, left * 1000);
  };
  preview.addEventListener('timeupdate', stopAtEnd);
  // Whoever moves the player away from the selection hears the rest of the file.
  preview.addEventListener('seeking', () => { if (preview.currentTime < start - .1 || preview.currentTime > end) playingSelection = false; });
  query('[data-seek-start]').addEventListener('click', () => {
    preview.currentTime = start;
    playingSelection = true;
    preview.play().catch(() => {});
  });
  onFiles(fileInput, async ([chosen]) => {
    file = chosen;
    outdate();
    duration = start = end = 0;
    peaks = null;
    playingSelection = false;
    showControls();
    showSelection();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = '';
    preview.removeAttribute('src');
    status.textContent = 'Loading preview…';
    // In a recording that does not state its length, WebKit on Linux jumps to no place behind the part that it has read.
    const played = await withLength(chosen).catch(() => chosen);
    if (file !== chosen) return;
    objectUrl = URL.createObjectURL(played);
    if (!audio) prepareFilm(preview, file);
    preview.src = audio ? objectUrl : filmAddress(objectUrl);
    try {
      let length = 0;
      if (audio) {
        const decoded = await openSound(await file.arrayBuffer())
          .catch(() => { throw new Error(`This browser cannot open ${chosen.name}. Audio Converter can turn many other formats into WAV.`); });
        if (file !== chosen) return; // another file was chosen meanwhile
        length = decoded.duration;
        const count = 240, part = decoded.length / count, peak = waveform(channelsOf(decoded));
        peaks = Array.from({ length: count }, (_, index) => Math.min(1, peak(index * part, (index + 1) * part)));
      } else {
        await new Promise((resolve, reject) => {
          const ready = () => resolve();
          preview.addEventListener('loadedmetadata', ready, { once: true });
          preview.addEventListener('error', () => reject(new Error(`This browser cannot play ${chosen.name}. Video Converter can turn many other formats into MP4.`)), { once: true });
        });
        length = await playableDuration(preview, chosen);
        if (file !== chosen) return;
      }
      if (!Number.isFinite(length) || length <= 0) throw new Error('The media duration could not be read.');
      duration = end = length;
      // Steps of about 0.01 s that also reach the end of the file.
      startInput.step = endInput.step = 1 / Math.max(1, Math.round(length * 100));
      startTime.max = endTime.max = length;
      showControls();
      showSelection();
      status.textContent = `Loaded ${file.name} (${trimClock(duration)}). Drag the sliders or type the times, then export.`;
    } catch (error) {
      const reason = await whyUnread(chosen, reasonOf(error));
      if (file === chosen) status.textContent = reason;
    }
  }, { keep: true });
  exportButton.addEventListener('click', async () => {
    if (!file || exporting) return;
    // A time that was just typed counts too, also when the button does not take the focus.
    if ([startTime, endTime].includes(document.activeElement)) document.activeElement.blur();
    exporting = true;
    stopButton.hidden = false;
    handOver(exportButton, stopButton);
    showControls();
    const source = file, before = result.changes, from = start, length = end - start, toEnd = end >= duration, name = file.name.replace(/\.[^.]+$/, '') + '-trim';
    status.textContent = 'Encoding the trim…';
    controller = new AbortController();
    let exported = length;
    const notes = [];
    try {
      const output = await engineTask([source], async job => {
        const finish = async (made, type) => {
          const bytes = await job.result(made, { [kind]: true });
          // Browsers may find the end of a file that breaks off by themselves. Up to there the length counts that it states.
          const broken = await job.brokenOff(undefined, made, toEnd ? undefined : length);
          if (broken) { notes.unshift(broken); exported = await job.duration(kind, made); }
          return download(name + made.slice(made.lastIndexOf('.')), bytes, type);
        };
        const info = await job.probe(), track = needTrack(info, kind), part = ['-ss', from.toFixed(6), '-t', length.toFixed(6)];
        if (audio) {
          await job.exec(['-i', job.names[0], ...part, '-map', '0:a:0', '-vn', '-c:a', wavCodec([track]), 'trimmed.wav'], { seconds: length });
          return finish('trimmed.wav', 'audio/wav');
        }
        const { video: pictures, audio: sound } = tracksOf(info), chapters = chaptersOf(info);
        const covers = await coverArgs(job, info, 'MP4', { first: pictures.length, start: from });
        if (covers.lost) notes.push('The cover picture was left out, because MP4 cannot hold it.');
        const opened = openChapters('MP4', chapters, from, length);
        const marks = opened.note ? await chapterArgs(job, opened.chapters, 1 + covers.inputs.filter(value => value === '-i').length) : { inputs: [], args: [] };
        if (opened.note) notes.push(opened.note);
        await job.exec(['-i', job.names[0], ...covers.inputs, ...marks.inputs, ...part, ...[...pictures, ...sound].flatMap(stream => ['-map', '0:' + stream.index]), ...pictures.flatMap((stream, i) => ['-filter:v:' + i, evenSizeOf(stream)]), ...marks.args, ...videoArgs('MP4', { audio: sound }), ...covers.args, 'trimmed.mp4'], { seconds: length });
        return finish('trimmed.mp4', 'video/mp4');
      }, { signal: controller.signal, progress: text => { if (before === result.changes) status.textContent = text; } });
      if (before !== result.changes) throw new Error('Stopped.');
      result.show(output.blob, output.name);
      status.textContent = [`Trim exported (${trimClock(exported)}).`, ...notes].join(' ');
    } catch (error) {
      // After another file was chosen, the line tells about that one.
      const gone = await isGone(source);
      if (file === source) status.textContent = before !== result.changes ? 'The export was stopped, because the selection was changed. Export it again.' : gone ? goneNote(source.name, { again: 'Choose' }) : reasonOf(error);
    } finally {
      exporting = false;
      showControls();
      if (document.activeElement === stopButton) exportButton.focus();
      stopButton.hidden = true;
    }
  });
  return () => {
    file = null;
    controller?.abort();
    clearTimeout(timer);
    preview.pause?.();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    links.clear();
  };
}
function mountAudioTrim(host) { return mountTrimWidget(host, 'audio'); }
function mountVideoTrim(host) { return mountTrimWidget(host, 'video'); }
const KANBAN_CARD = 'application/x-localkit-card';
function mountKanban(host) {
  const columns = [['todo', 'To do'], ['doing', 'Doing'], ['done', 'Done']];
  host.innerHTML = `<div class="widget-panel"><div class="widget-controls"><input data-card placeholder="New card text" aria-label="New card text"><select data-column aria-label="Column">${columns.map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select><button class="button primary-button" data-start>Add card</button><button class="button secondary-button" data-export>Export JSON</button></div><div class="kanban">${columns.map(([id, label]) => `<section class="kanban-col" data-column-id="${id}"><h3>${label}</h3><div data-cards></div></section>`).join('')}</div><p role="status">Drag cards between columns. Stored only in this browser.</p></div>`;
  const first = { todo: ['Try a card'], doing: [], done: [] };
  const withColumns = stored => ({ ...stored, ...Object.fromEntries(columns.map(([id]) => [id, stored[id] || []])) });
  const status = host.querySelector('[role=status]'), cardInput = host.querySelector('[data-card]'), columnSelect = host.querySelector('[data-column]');
  const draft = keepDraft('kanban-board', { card: cardInput, column: columnSelect });
  const kept = storeTeller(status);
  let board = first;
  const change = (edit, failure) => kept(changeStored('kanban', first, stored => edit(withColumns(stored))), failure);
  // Takes a card out of its column and puts it in front of the card that is at `place` now. Returns the board, or undefined
  // when the card is gone.
  const moved = (stored, { column, index, text }, to, place) => {
    const cards = withoutEntry(stored[column], text, index);
    if (!cards) return undefined;
    const left = { ...stored, [column]: cards };
    return { ...left, [to]: left[to].toSpliced(column === to && index < place ? place - 1 : place, 0, text) };
  };
  const labelOf = id => columns.find(([other]) => other === id)[1];
  const move = (card, to, place) => {
    if (!change(stored => moved(stored, card, to, place), 'The card was not moved.')) return null;
    const now = card.column === to && card.index < place ? place - 1 : place;
    status.textContent = `Card moved: ${labelOf(to)}, ${now + 1} of ${board[to].length}.`;
    return host.querySelectorAll(`[data-column-id="${to}"] .kanban-card`)[now];
  };
  const render = () => {
    board = withColumns(load('kanban', first));
    columns.forEach(([id], at) => {
      const container = host.querySelector(`[data-column-id="${id}"] [data-cards]`);
      showRows(container, board[id].map((text, index) => {
        const card = document.createElement('div');
        card.className = 'kanban-card';
        card.draggable = true;
        card.innerHTML = '<span></span><button type="button" data-delete title="Delete card">×</button><div></div>';
        card.firstChild.textContent = text;
        // Not as text: Safari sends a text that is dropped on its bars to a search engine.
        card.addEventListener('dragstart', event => event.dataTransfer.setData(KANBAN_CARD, JSON.stringify({ column: id, index, text })));
        const remove = card.querySelector('[data-delete]');
        remove.setAttribute('aria-label', 'Delete card ' + text);
        remove.addEventListener('click', () => mayDelete('card', text) && change(stored => {
          const cards = withoutEntry(stored[id], text, index);
          return cards && { ...stored, [id]: cards };
        }, 'The card was not deleted.'));
        const before = columns[at - 1]?.[0], after = columns[at + 1]?.[0];
        for (const [name, sign, title, to, place] of [
          ['before', '←', before && 'Move to ' + labelOf(before), before, before && board[before].length],
          ['up', '↑', 'Move up', index > 0 && id, index - 1],
          ['down', '↓', 'Move down', index < board[id].length - 1 && id, index + 2],
          ['after', '→', after && 'Move to ' + labelOf(after), after, after && board[after].length],
        ]) {
          if (!title) continue;
          const button = document.createElement('button');
          button.type = 'button'; button.dataset.move = name; button.textContent = sign; button.title = title; button.disabled = !to;
          button.setAttribute('aria-label', `${title}: ${text}`);
          button.addEventListener('click', () => {
            const there = move({ column: id, index, text }, to, place);
            // The same button of the moved card, or the next one that can be used
            (there?.querySelector(`[data-move=${name}]:enabled`) || there?.querySelector('[data-move]:enabled'))?.focus();
          });
          card.lastChild.append(button);
        }
        return card;
      }));
    });
  };
  // Shows where a dragged card would land: above the first card whose middle is below the pointer.
  const placeAt = (columnEl, y) => {
    const cards = [...columnEl.querySelectorAll('.kanban-card')], place = cards.findIndex(card => { const { top, height } = card.getBoundingClientRect(); return y < top + height / 2; });
    return place < 0 ? cards.length : place;
  };
  const clearMark = () => host.querySelectorAll('.drop-above, .drop-below').forEach(card => card.classList.remove('drop-above', 'drop-below'));
  host.firstElementChild.addEventListener('dragend', clearMark);
  host.querySelectorAll('.kanban-col').forEach(columnEl => {
    columnEl.addEventListener('dragover', event => {
      event.preventDefault();
      clearMark();
      if (event.dataTransfer.types.includes('Files')) return;
      const cards = columnEl.querySelectorAll('.kanban-card'), place = placeAt(columnEl, event.clientY);
      if (place < cards.length) cards[place].classList.add('drop-above');
      else (cards[place - 1] || columnEl.querySelector('h3')).classList.add('drop-below');
    });
    columnEl.addEventListener('dragleave', event => { if (!columnEl.contains(event.relatedTarget)) clearMark(); });
    columnEl.addEventListener('drop', event => {
      clearMark();
      if (event.dataTransfer.files.length) return;
      event.preventDefault();
      try {
        const card = JSON.parse(event.dataTransfer.getData(KANBAN_CARD));
        if (columns.some(([id]) => id === card.column)) move(card, columnEl.dataset.columnId, placeAt(columnEl, event.clientY));
      } catch { /* Ignore foreign drops. */ }
    });
  });
  addOnEnter(host.querySelector('[data-start]'), [cardInput]);
  host.querySelector('[data-start]').addEventListener('click', () => {
    const text = cardInput.value.trim(), column = columnSelect.value;
    if (!text) { status.textContent = 'Enter the text of the card.'; return; }
    if (!change(stored => ({ ...stored, [column]: [...stored[column], text] }), 'The card was not added.')) return;
    cardInput.value = '';
    draft.clear();
    status.textContent = 'Card added.';
  });
  host.querySelector('[data-export]').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(board, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url; link.download = 'kanban.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  render();
  const endWatch = watchStored('kanban', render), endOlder = watchOlderTabs(host, 'kanban', first, boardParts(columns.map(([id]) => id)));
  return () => { draft.close(); endWatch(); endOlder(); };
}
function mountM3uPlayer(host) {
  host.innerHTML = `<div class="widget-panel">
    <label>Playlist (.m3u) <input type="file" accept=".m3u,.m3u8"></label>
    <div class="encoding-choices" data-encodings hidden></div>
    <label>Audio files <input type="file" accept="${SOUNDS}" multiple></label>
    <label>Or paste playlist text <textarea rows="4" placeholder="#EXTM3U"></textarea></label>
    <div class="widget-controls"><button class="button secondary-button" data-prev>Previous</button><button class="button primary-button" data-playpause>Play</button><button class="button secondary-button" data-next>Next</button></div>
    <p role="status">Load a playlist and its audio files.</p><ol class="playlist"></ol></div>`;
  const [playlistInput, audioInput] = host.querySelectorAll('input[type=file]');
  const area = host.querySelector('textarea');
  const listEl = host.querySelector('.playlist');
  const status = host.querySelector('[role=status]');
  const playButton = host.querySelector('[data-playpause]');
  let tracks = [], fileOf = audioFinder([]), current = -1;
  const player = new Audio();
  const links = fileLinks();
  const renderList = () => {
    showRows(listEl, tracks.map((track, i) => `<li><button class="button ${i === current ? 'primary-button' : 'secondary-button'}" data-index="${i}">${i + 1}. ${esc(track.title)}${fileOf(track.path) ? '' : ' (missing audio)'}</button></li>`).join(''));
    listEl.querySelectorAll('button').forEach(button => button.addEventListener('click', () => play(Number(button.dataset.index))));
  };
  const loadText = text => { tracks = parsePlaylist(text); current = -1; renderList(); status.textContent = `${tracks.length} ${tracks.length === 1 ? 'track' : 'tracks'}. Add the matching audio files to play them.`; };
  // Older players write .m3u files in the character set of the computer, .m3u8 is always UTF-8.
  const open = fileOpener(file => readFileText(file, bytes => decodeText(bytes, /\.m3u8$/i.test(file.name) ? 'utf-8' : '')), message => { status.textContent = message; });
  const openPlaylist = async file => {
    const found = await open(file);
    if (!found) return;
    loadText(found.text);
    const note = encodingNote(found);
    if (note) status.textContent += ' ' + note;
    showEncodings(host.querySelector('[data-encodings]'), [file], ([file]) => openPlaylist(file));
  };
  onFiles(playlistInput, ([file]) => openPlaylist(file), { keep: true });
  area.addEventListener('change', () => loadText(area.value));
  onFiles(audioInput, files => {
    fileOf = audioFinder(files);
    renderList();
    status.textContent = `${files.length} audio ${files.length === 1 ? 'file' : 'files'} loaded.`;
  }, { keep: true });
  const start = () => {
    const own = player.src;
    return player.play().catch(error => {
      // Another track or a pause came before the sound began.
      if (error.name === 'AbortError' || own !== player.src) return;
      player.pause();
      status.textContent = 'Playback was blocked or the format is unsupported.';
    });
  };
  const play = index => {
    const track = tracks[index];
    if (!track) { status.textContent = 'Load a playlist and its audio files.'; return; }
    const file = fileOf(track.path);
    if (!file) { status.textContent = 'Missing audio file: ' + trackName(track.path); return; }
    current = index;
    player.src = links.url(file);
    status.textContent = 'Playing: ' + track.title;
    void start();
    renderList();
  };
  // Plays the next track in one direction that has its audio file. Returns false when there is none.
  const step = (by, from = current) => {
    for (let index = from + by; index in tracks; index += by) if (fileOf(tracks[index].path)) { play(index); return true; }
    return false;
  };
  playButton.addEventListener('click', () => {
    if (!player.paused) player.pause();
    else if (current < 0 || player.ended) step(1, -1) || play(0);
    else { status.textContent = 'Playing: ' + tracks[current].title; void start(); }
  });
  host.querySelector('[data-next]').addEventListener('click', () => step(1) || play(Math.min(current + 1, tracks.length - 1)));
  host.querySelector('[data-prev]').addEventListener('click', () => step(-1) || play(Math.max(current - 1, 0)));
  for (const type of ['play', 'pause', 'ended']) player.addEventListener(type, () => { playButton.textContent = player.paused || player.ended ? 'Play' : 'Pause'; });
  player.addEventListener('ended', () => { if (!step(1)) status.textContent = 'The playlist has ended.'; });
  return () => { player.pause(); player.removeAttribute('src'); player.load(); links.clear(); };
}
function mountEyedropper(host) {
  host.innerHTML = `<div class="widget-panel"><div class="widget-controls"><button class="button primary-button" data-pick>Pick a color from the screen</button></div><div class="swatches"></div><p role="status">Picked colors are saved here. Click a swatch to copy its hex value.</p></div>`;
  const box = host.querySelector('.swatches');
  const status = host.querySelector('[role=status]');
  const key = 'widget:eyedropper';
  const render = () => {
    box.innerHTML = load(key, []).map(esc).map(hex => `<button class="swatch" data-hex="${hex}" title="${hex}" style="--swatch:${hex}">${hex}</button>`).join('');
    box.querySelectorAll('.swatch').forEach(el => el.addEventListener('click', () => copyAndSay(el.dataset.hex, text => { status.textContent = text; }, 'Copied ' + el.dataset.hex)));
  };
  render();
  host.querySelector('[data-pick]').addEventListener('click', async () => {
    if (typeof EyeDropper === 'undefined') { status.textContent = whyUnavailable('This browser has no color picker for the screen. Use Chromium, Chrome or Edge.'); return; }
    try {
      const result = await new EyeDropper().open();
      const kept = changeStored(key, [], colors => colors.includes(result.sRGBHex) ? undefined : [result.sRGBHex, ...colors].slice(0, 24));
      status.textContent = 'Picked ' + result.sRGBHex + (kept ? '' : '. It was not saved. ' + saveProblem());
      playTone(990, 0.06);
    } catch { status.textContent = 'Picker dismissed.'; }
  });
  const endWatch = watchStored(key, render), endOlder = watchOlderTabs(host, key, [], { ...listParts(), limit: 24 });
  return () => { endWatch(); endOlder(); };
}
// Adds text to the end of an element. The text is kept in blocks, so that a new line takes the same time however long the
// log is, and pieces that come quickly one after the other are added together. The oldest blocks are left out at some point.
const LOG_BLOCK = 8000, LOG_LENGTH = 1000000; // characters in a block and in the log
function longLog(log) {
  let waiting = '', timer = null, block = null, total = 0;
  const lengths = []; // of the blocks, the oldest first
  const show = () => {
    // Whoever has scrolled up goes on reading there.
    const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 8;
    for (let at = 0; at < waiting.length;) {
      if (!block) {
        block = log.appendChild(document.createElement('div')).appendChild(document.createTextNode(''));
        lengths.push(0);
      }
      // A block ends with a line, and a line that does not end is divided when it is as long as ten blocks.
      const length = lengths.at(-1), line = waiting.indexOf('\n', at + Math.max(0, LOG_BLOCK - length)), most = at + LOG_BLOCK * 10 - length;
      let end = Math.min(line < 0 ? waiting.length : line + 1, most);
      if (end === most && /^[\ud800-\udbff][\udc00-\udfff]/.test(waiting.slice(end - 1, end + 1))) end++;
      block.appendData(waiting.slice(at, end));
      total += end - at;
      if ((lengths[lengths.length - 1] += end - at) >= LOG_BLOCK * 10 || line >= 0) block = null;
      at = end;
      while (total - lengths[0] >= LOG_LENGTH) {
        total -= lengths.shift();
        log.querySelector('div:not([data-left-out])').remove();
        if (!log.querySelector('[data-left-out]')) log.insertAdjacentHTML('afterbegin', `<div data-left-out>The oldest lines were left out. The log holds the last ${LOG_LENGTH.toLocaleString()} characters.\n</div>`);
      }
    }
    waiting = '';
    if (atEnd) log.scrollTop = log.scrollHeight;
  };
  const later = () => { timer = null; if (waiting) { show(); timer = setTimeout(later, 50); } };
  return {
    append(text) { waiting += text; if (timer === null) later(); },
    stop() { clearTimeout(timer); timer = -1; },
  };
}
function mountSerialConsole(host) {
  host.innerHTML = `<div class="widget-panel">
    <div class="widget-controls"><button class="button primary-button" data-connect>Connect</button><label>Baud <input type="number" value="9600" min="300" step="1"></label></div>
    <label>Send <input type="text" data-send placeholder="Text to send, Enter to send"></label>
    <p role="status">Not connected. Serial requires Chromium with Web Serial support.</p>
    <pre class="serial-log" role="log" aria-label="Received and sent text" tabindex="0"></pre></div>`;
  const log = host.querySelector('.serial-log');
  const send = host.querySelector('[data-send]');
  const connectButton = host.querySelector('[data-connect]');
  let port = null, reader = null, reading = Promise.resolve(), leaving = false, closed = false;
  const say = text => { host.querySelector('[role=status]').textContent = oneStop(text); };
  const { append, stop } = longLog(log);
  async function read(from) {
    // After an error that is not serious, such as a wrong parity bit, the port has a new stream.
    for (let last = null; from.readable && from.readable !== last && !leaving;) {
      last = from.readable;
      const decoder = new TextDecoder();
      reader = last.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          append(decoder.decode(value, { stream: true }));
        }
        break;
      } catch (error) { if (!leaving) append('\n' + error.message + '\n'); } finally { reader.releaseLock(); reader = null; }
    }
  }
  // The port can be closed only when nothing reads from it any more.
  async function disconnect() {
    const open = port;
    if (!open) return;
    leaving = true;
    const release = holdButton(connectButton);
    try {
      await reader?.cancel().catch(() => {});
      await reading;
      await open.close();
      append('\n[disconnected]\n');
    } catch (error) { append('\nThe port could not be closed: ' + error.message + '\n'); }
    say('Not connected.');
    port = null;
    leaving = false;
    release();
    connectButton.textContent = 'Connect';
  }
  connectButton.addEventListener('keydown', ignoreHeld); // It connects and disconnects.
  connectButton.addEventListener('click', async () => {
    if (port) { await disconnect(); return; }
    if (!navigator.serial) { append('\n' + whyUnavailable('Web Serial is not available in this browser.') + '\n'); return; }
    const release = holdButton(connectButton);
    try {
      const chosen = await navigator.serial.requestPort();
      if (closed) return;
      await chosen.open({ baudRate: Number(host.querySelector('input[type=number]').value) || 9600 });
      port = chosen;
      if (closed) { await port.close(); return; }
      connectButton.textContent = 'Disconnect';
      append('\n[connected]\n');
      say('Connected.');
      reading = read(chosen);
      // The device was unplugged.
      void reading.then(() => { if (port === chosen && !leaving) void disconnect(); });
    } catch (error) { append('\n' + (error.message || 'Connection failed') + '\n'); }
    release();
  });
  send.addEventListener('keydown', async event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    if (!port) { say('Not sent. Connect a port first.'); return; }
    if (!port.writable) { say('Not sent. The port takes no text.'); return; }
    if (port.writable.locked) { say('Not sent. The text before is still on its way.'); return; }
    say('Connected.');
    const text = send.value, writer = port.writable.getWriter();
    append('\n> ' + text + '\n'); // before the answer of the device
    try {
      await writer.write(new TextEncoder().encode(text + '\r\n'));
      if (send.value === text) send.value = '';
    } catch (error) { append('\nThe text was not sent: ' + error.message + '\n'); } finally { writer.releaseLock(); }
  });
  return () => { closed = true; stop(); void disconnect(); };
}
function mountBubbleLevel(host) {
  host.innerHTML = `<div class="widget-panel"><canvas class="level-pad" width="280" height="280" role="img" aria-label="Bubble level"></canvas><div class="widget-controls" style="justify-content:center"><button type="button" class="button secondary-button" data-allow hidden>Allow motion access</button></div><p role="status"></p></div>`;
  const canvas = host.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const status = host.querySelector('[role=status]');
  const allow = host.querySelector('[data-allow]');
  let tiltX = 0, tiltY = 0, sideways = 0, forward = 0, shown = false, dragging = false;
  const draw = () => {
    const size = canvas.width, center = size / 2, maxOffset = size * 0.34;
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#101512';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#87d8d2';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(center, center, size * 0.42, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#3a4a44';
    ctx.beginPath(); ctx.arc(center, center, size * 0.16, 0, Math.PI * 2); ctx.stroke();
    const x = center + Math.max(-maxOffset, Math.min(maxOffset, tiltX / 45 * maxOffset));
    const y = center + Math.max(-maxOffset, Math.min(maxOffset, tiltY / 45 * maxOffset));
    ctx.fillStyle = '#d3f578';
    ctx.beginPath(); ctx.arc(x, y, size * 0.09, 0, Math.PI * 2); ctx.fill();
    if (!shown) return;
    const degX = Math.round(Math.abs(sideways) * 10) / 10, degY = Math.round(Math.abs(forward) * 10) / 10;
    status.textContent = `Tilt ${degX}° sideways, ${degY}° forward. ${Math.abs(sideways) < 1.2 && Math.abs(forward) < 1.2 ? 'Level.' : ''}`;
  };
  const onOrientation = event => {
    // A computer without a tilt sensor sends one event without values.
    if (event.gamma === null || event.beta === null) { if (!shown) status.textContent = 'This device reports no tilt. Drag on the pad to move the bubble.'; return; }
    if (dragging) return;
    const tilt = tiltOf(event.beta, event.gamma, screen.orientation?.angle);
    ({ sideways, forward } = tilt);
    tiltX = tilt.right;
    tiltY = -tilt.up;
    shown = true;
    draw();
  };
  const listen = () => window.addEventListener('deviceorientation', onOrientation);
  status.textContent = globalThis.isSecureContext ? 'Lay the device flat or stand it on an edge, or drag on the pad to move the bubble.' : `${NEEDS_SECURE} Without it, only dragging on the pad moves the bubble.`;
  listen();
  // Safari on iPhones asks the user first, and only after a press on a button.
  if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) {
    const ask = () => DeviceOrientationEvent.requestPermission().then(answer => {
      allow.hidden = answer === 'granted';
      if (allow.hidden) { window.removeEventListener('deviceorientation', onOrientation); if (host.contains(canvas)) listen(); }
      else status.textContent = 'Motion access was not allowed. Dragging on the pad moves the bubble. Reload the page to be asked again.';
    }).catch(() => { allow.hidden = false; });
    allow.addEventListener('click', ask);
    void ask();
  }
  canvas.addEventListener('pointerdown', event => { dragging = true; canvas.setPointerCapture(event.pointerId); move(event); });
  const move = event => {
    if (!dragging) return;
    const rect = canvas.getBoundingClientRect();
    sideways = tiltX = ((event.clientX - rect.left) / rect.width - 0.5) * 90;
    forward = tiltY = ((event.clientY - rect.top) / rect.height - 0.5) * 90;
    shown = true;
    draw();
  };
  canvas.addEventListener('pointermove', move);
  for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, () => { dragging = false; });
  draw();
  return () => window.removeEventListener('deviceorientation', onOrientation);
}
function mountCameraFilters(host, app) {
  host.innerHTML = `<div class="widget-panel">
    <video autoplay playsinline muted aria-label="Camera preview"></video>
    <label>Filter <select aria-label="Filter"><option>None</option><option>Grayscale</option><option>Sepia</option><option>Invert</option><option>Hue shift</option><option>High contrast</option><option>Warm</option><option>Cool</option><option>Vintage</option></select></label>
    <div class="widget-controls"><button class="button primary-button" data-capture>Capture photo</button></div>
    <p role="status">Camera starts on open.</p></div>`;
  const video = host.querySelector('video');
  const select = host.querySelector('select');
  const status = host.querySelector('[role=status]');
  const filters = { None: '', Grayscale: 'grayscale(1)', Sepia: 'sepia(0.8)', Invert: 'invert(1)', 'Hue shift': 'hue-rotate(120deg)', 'High contrast': 'contrast(1.6) saturate(1.3)', Warm: 'sepia(0.35) saturate(1.4) hue-rotate(-12deg)', Cool: 'saturate(1.1) hue-rotate(18deg) brightness(1.05)', Vintage: 'sepia(0.5) contrast(0.9) brightness(0.92) saturate(0.75)' };
  select.addEventListener('change', () => { video.style.filter = filters[select.value]; status.textContent = 'Filter: ' + select.value; });
  const links = fileLinks();
  let photos = 0;
  // Photos of the same second get a number.
  const names = new Set();
  const newName = () => {
    const first = recordingName('camera-photo', 'image/png');
    let name = first;
    for (let i = 2; names.has(name); i++) name = first.replace('.png', `-${i}.png`);
    names.add(name);
    return name;
  };
  const keeper = recordingKeeper(app);
  let stream = null, closed = false, gone = '';
  if (!navigator.mediaDevices) status.textContent = whyUnavailable('This browser gives no access to a camera.');
  navigator.mediaDevices?.getUserMedia({ video: true, audio: false }).then(media => {
    if (closed) { media.getTracks().forEach(track => track.stop()); return; }
    stream = media;
    video.srcObject = media;
    status.textContent = 'The camera is on.';
    for (const track of media.getTracks()) track.addEventListener('ended', () => {
      if (closed) return;
      video.srcObject = null;
      status.textContent = gone = 'The camera has stopped. Open this tool again to turn it on.';
    });
  }).catch(() => { status.textContent = 'Camera unavailable or permission denied. Photos can still be captured from an uploaded image on the photo tools.'; });
  host.querySelector('[data-capture]').addEventListener('click', async () => {
    if (gone || !video.videoWidth) { status.textContent = gone || 'No camera frame yet.'; return; }
    const filter = select.value, name = newName();
    let blob;
    try {
      const canvas = canvasOf(video.videoWidth, video.videoHeight);
      drawFiltered(canvas.getContext('2d'), video, filters[filter]);
      blob = await imageBlob(canvas);
    } catch (error) { if (!closed) status.textContent = 'The photo was not taken. ' + error.message; return; }
    if (closed) { await rescue(app, blob, name); return; }
    const link = links.link(blob, name, 'photo ' + (++photos));
    link.textContent = 'Download ' + name;
    link.className = 'button primary-button';
    host.querySelector('.widget-controls').append(link);
    status.textContent = 'Captured with filter: ' + filter;
    if (!await keeper.add(link, blob, name) && !closed && keeper.open(link)) status.textContent += '. The photo is not kept in Your Files.';
  });
  return () => { closed = true; keeper.leave(); stream?.getTracks().forEach(track => track.stop()); links.clear(); };
}
function mountFlashcards(host) {
  host.innerHTML = `<div class="widget-panel">
    <label>Deck, one card per line as term = definition <textarea rows="4"></textarea></label>
    <button type="button" class="flashcard"></button>
    <div class="widget-controls"><button class="button secondary-button" data-shuffle>Shuffle</button><button class="button secondary-button" data-unknown>Still learning</button><button class="button primary-button" data-known>Know it</button></div>
    <p role="status"></p><p class="sr-only" aria-live="polite" data-spoken></p></div>`;
  const area = host.querySelector('textarea');
  const card = host.querySelector('.flashcard');
  // Only the letters of this node change: WebKit sends no click when the text under the pressed button is replaced, which
  // happens when a click on the card ends the typing in the deck.
  const words = card.appendChild(document.createTextNode(''));
  const spoken = host.querySelector('[data-spoken]');
  const status = host.querySelector('[role=status]');
  const sample = 'France = Paris\nJapan = Tokyo\nBrazil = Brasília\nCanada = Ottawa\nAustralia = Canberra';
  const unsaved = keepUnstored('widget:flashcards-text', () => { soon.flush(); return failed || marks.size ? { stored, text: area.value, marks: [...marks] } : undefined; });
  let stored = unsaved.left?.stored ?? load('widget:flashcards-text', sample); // the deck as this tab has last read or stored it
  area.value = unsaved.left?.text ?? stored;
  const marks = new Map(unsaved.left?.marks); // cards that were marked as known or not, until that is stored
  const withMarks = (ids, changed = marks) => { const all = new Set(ids); for (const [id, mark] of changed) if (mark) all.add(id); else all.delete(id); return all; };
  const storeMarks = () => { const changed = new Map(marks); if (changeStored('widget:flashcards-known', [], ids => [...withMarks(ids, changed)])) marks.clear(); };
  let known = withMarks(load('widget:flashcards-known', []));
  if (marks.size) storeMarks();
  let deck = [], index = 0, flipped = false, failed = false;
  // Spreadsheets and flashcard programs put a tab between the two sides, and there E=mc^2 is one side. In a deck that was
  // typed, a line such as "France = Paris" can have a tab further back.
  const parse = () => {
    const lines = area.value.split('\n').filter(line => line.trim()), tabbed = lines.every(line => line.includes('\t'));
    const sides = line => (line.includes('\t') && (tabbed || !/^[^\t]* = /.test(line)) ? /^(.*?)\t(.*)$/s : /^(.*?)=(.*)$/s).exec(line)?.slice(1).map(part => part.trim());
    deck = lines.map(sides).filter(parts => parts?.[0]).map(([term, def]) => ({ term, def, id: term }));
  };
  const say = () => {
    const knownCount = deck.filter(c => known.has(c.id)).length;
    const problem = failed ? `The deck was not saved. ${saveProblem()} ` : marks.size ? `What you know was not saved. ${saveProblem()} ` : '';
    status.textContent = `${problem}${deck.length ? index + 1 : 0} / ${deck.length} · ${knownCount} known. Click the card, or press Enter or Space on it, to flip.`;
  };
  const render = () => {
    const current = deck[index];
    words.data = current ? (flipped ? current.def : current.term) : 'Add cards to begin.';
    card.classList.toggle('flipped', flipped);
    say();
  };
  const show = () => { render(); spoken.textContent = card.textContent; };
  const soon = saveSoon(() => {
    const before = stored, mine = area.value;
    failed = !changeStored('widget:flashcards-text', before, theirs => mergeText(before, theirs, mine));
    if (!failed) {
      stored = load('widget:flashcards-text', mine);
      if (area.value !== stored) area.value = stored;
    }
    say();
  });
  area.addEventListener('input', soon.later);
  const restart = () => { parse(); index = 0; flipped = false; render(); };
  area.addEventListener('change', () => { soon.flush(); restart(); });
  const endWatches = [
    watchStored('widget:flashcards-text', () => {
      const text = load('widget:flashcards-text', sample);
      if (failed) soon.later(); // joined with the deck of the other tab
      if (soon.waiting || text === area.value) return;
      stored = area.value = text;
      restart();
    }),
    watchStored('widget:flashcards-known', () => { known = withMarks(load('widget:flashcards-known', [])); render(); }),
    watchOlderTabs(host, 'widget:flashcards-text', sample, lineParts),
    watchOlderTabs(host, 'widget:flashcards-known', [], listParts(id => `“${id}” as known`)),
  ];
  card.addEventListener('click', () => { flipped = !flipped; show(); });
  const advance = mark => {
    const current = deck[index];
    if (!current) return;
    marks.set(current.id, mark);
    known = withMarks(known);
    storeMarks();
    flipped = false;
    index = (index + 1) % deck.length;
    show();
  };
  host.querySelector('[data-known]').addEventListener('click', () => advance(true));
  host.querySelector('[data-unknown]').addEventListener('click', () => advance(false));
  host.querySelector('[data-shuffle]').addEventListener('click', () => {
    parse();
    for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    index = 0; flipped = false; show();
  });
  parse();
  render();
  if (unsaved.left) soon.later();
  return () => { soon.close(); endWatches.forEach(end => end()); unsaved.close(); };
}
function mountTypingTest(host) {
  const passage = 'LocalKit runs entirely in your browser. Nothing you type leaves this page, so practice freely and watch your speed climb.';
  host.innerHTML = `<div class="widget-panel">
    <label>Passage <textarea rows="3">${passage}</textarea></label>
    <div class="typing-passage"></div>
    <label>Type here <input type="text" data-type autocomplete="off" spellcheck="false"></label>
    <div class="widget-controls"><button class="button primary-button" data-reset>Restart</button></div>
    <p role="status"></p></div>`;
  const area = host.querySelector('textarea');
  const display = host.querySelector('.typing-passage');
  const input = host.querySelector('[data-type]');
  const status = host.querySelector('[role=status]');
  let startTime = null, endTime = null;
  // What a one-line box and a plain keyboard can produce: plain spaces, straight quotes and dashes, no invisible characters.
  // The joiners U+200C and U+200D stay, because emoji and some scripts need them.
  const typeable = text => text.replace(/[\u00ad\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, '').normalize('NFC').replace(/\s/g, ' ').replace(/[‘’‚‛]/g, "'").replace(/[“”„‟]/g, '"').replace(/[‐‑‒–—]/g, '-').replace(/…/g, '...');
  let target = [], spans = [];
  const showPassage = () => {
    target = characters(typeable(area.value).replace(/ +/g, ' ').trim());
    display.innerHTML = target.map(char => `<span class="pending">${esc(char)}</span>`).join('');
    spans = [...display.children];
  };
  const render = () => {
    const typed = characters(typeable(input.value));
    // A letter that still waits for its accent or vowel sign is neither right nor wrong yet.
    const last = typed.length - 1;
    if (last >= 0 && typed.length < target.length && typed[last] !== target[last] && target[last]?.normalize('NFD').startsWith(typed[last].normalize('NFD'))) typed.pop();
    // Only what has changed, because a long passage takes longer to show than a key.
    spans.forEach((span, i) => {
      const now = i < typed.length ? (typed[i] === target[i] ? 'correct' : 'incorrect') : 'pending';
      if (span.className !== now) span.className = now;
    });
    if (!input.value) { startTime = null; endTime = null; status.textContent = ''; return; }
    if (!target.length) { status.textContent = 'Add a passage to type first.'; return; }
    startTime ??= performance.now();
    if (typed.length < target.length) endTime = null;
    else endTime ??= performance.now();
    const seconds = ((endTime ?? performance.now()) - startTime) / 1000;
    const correct = typed.filter((char, i) => char === target[i]).length;
    const wpm = seconds >= 1 ? Math.round(correct / 5 / (seconds / 60)) : '—';
    const accuracy = typed.length ? Math.round(correct / typed.length * 100) : 100;
    status.textContent = `${wpm} WPM · ${accuracy}% of typed characters correct · ${typed.length}/${target.length}`;
    if (endTime) status.textContent += ' · Done. Restart to try again.';
  };
  input.addEventListener('input', render);
  host.querySelector('[data-reset]').addEventListener('click', () => { input.value = ''; render(); input.focus(); });
  area.addEventListener('input', () => { showPassage(); render(); });
  showPassage();
  render();
}
function mountEarTrainer(host) {
  const intervals = [['Minor 2nd', 1], ['Major 2nd', 2], ['Minor 3rd', 3], ['Major 3rd', 4], ['Perfect 4th', 5], ['Perfect 5th', 7], ['Minor 6th', 8], ['Major 6th', 9], ['Octave', 12]];
  host.innerHTML = `<div class="widget-panel"><div class="clock-face">Ear Trainer</div>
    <div class="widget-controls"><button class="button primary-button" data-play>Play interval</button><button class="button secondary-button" data-replay>Replay</button></div>
    <div class="choice-row">${intervals.map(([name]) => `<button class="button secondary-button" data-answer="${name}">${name}</button>`).join('')}</div>
    <p role="status">Listen, then name the interval. Score 0 · Streak 0</p></div>`;
  const status = host.querySelector('[role=status]');
  let audio = null, answer = null, score = 0, streak = 0;
  const tone = (frequency, delay) => {
    audio ||= new AudioContext();
    audio.resume().catch(() => {}); // Leaving the tool before the sound has started rejects it.
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'sine';
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, audio.currentTime + delay);
    gain.gain.exponentialRampToValueAtTime(0.18, audio.currentTime + delay + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + delay + 0.55);
    osc.connect(gain).connect(audio.destination);
    osc.start(audio.currentTime + delay);
    osc.stop(audio.currentTime + delay + 0.6);
  };
  const play = () => {
    if (!answer) return;
    const base = 261.63;
    tone(base, 0);
    tone(base * 2 ** (answer[1] / 12), 0.65);
  };
  const report = outcome => { status.textContent = `${outcome} Score ${score} · Streak ${streak}.`; };
  host.querySelector('[data-play]').addEventListener('click', () => {
    answer = intervals[Math.floor(Math.random() * intervals.length)];
    play();
    status.textContent = 'Which interval was that?';
  });
  host.querySelector('[data-replay]').addEventListener('click', () => { if (answer) play(); else status.textContent = 'Play an interval first.'; });
  host.querySelectorAll('[data-answer]').forEach(button => button.addEventListener('click', () => {
    if (!answer) { status.textContent = 'Play an interval first.'; return; }
    if (button.dataset.answer === answer[0]) { score++; streak++; playTone(880, 0.08); report('Correct: ' + answer[0] + '.'); }
    else { const picked = button.dataset.answer; streak = 0; report(`That was ${/^[AEIOU]/.test(answer[0]) ? 'an' : 'a'} ${answer[0]}. You picked ${picked}.`); }
    answer = null;
    host.querySelector('[data-play]').focus();
  }));
  return () => audio?.close();
}
function mountChordLibrary(host) {
  const roots = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B'];
  const keyNames = { sharp: ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], flat: ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] };
  host.innerHTML = `<div class="widget-panel">
    <label>Root <select data-root aria-label="Root">${roots.map(r => `<option>${r}</option>`).join('')}</select></label>
    <label>Quality <select data-quality aria-label="Quality">${CHORD_QUALITIES.map(q => `<option>${q}</option>`).join('')}</select></label>
    <div class="chord-diagram"></div>
    <div class="piano-strip" role="group" aria-label="Piano keys"></div>
    <p role="status"></p></div>`;
  const rootSelect = host.querySelector('[data-root]');
  const qualitySelect = host.querySelector('[data-quality]');
  const diagram = host.querySelector('.chord-diagram');
  const piano = host.querySelector('.piano-strip');
  showFocused(piano);
  const status = host.querySelector('[role=status]');
  const render = () => {
    const root = rootSelect.value;
    const quality = qualitySelect.value;
    const title = root + (quality === 'Major' ? '' : /^[A-Z][a-z]+$/.test(quality) ? ' ' + quality : quality);
    const { base, frets } = guitarChord(root, quality);
    const showFrets = 5;
    const top = 36, row = 34, bottom = top + showFrets * row;
    const position = frets.map(fret => fret ?? 'x').join(' ');
    let svg = `<svg viewBox="0 0 250 ${bottom + 30}" role="img" aria-label="${title} guitar chord, frets from the lowest string to the highest: ${position}">`;
    for (let f = 0; f <= showFrets; f++) {
      const y = top + f * row;
      svg += `<line x1="30" y1="${y}" x2="170" y2="${y}" stroke="currentColor" stroke-width="${f === 0 && base === 0 ? 6 : 1.5}"/>`;
    }
    for (let s = 0; s < 6; s++) svg += `<line x1="${30 + s * 28}" y1="${top}" x2="${30 + s * 28}" y2="${bottom}" stroke="currentColor"/>`;
    // The first row is the shape's own fret, or fret 1 below the nut.
    const firstFret = Math.max(1, base);
    frets.forEach((fret, s) => {
      const x = 30 + s * 28;
      if (fret === null) svg += `<text x="${x}" y="22" text-anchor="middle" fill="currentColor">×</text>`;
      else if (fret === 0) svg += `<circle cx="${x}" cy="16" r="6" fill="none" stroke="currentColor"/>`;
      else svg += `<circle cx="${x}" cy="${top + (fret - firstFret + 0.5) * row}" r="9" fill="var(--accent)" stroke="currentColor" data-fret="${fret}"/>`;
    });
    if (base > 0) svg += `<text x="184" y="${top + 22}" fill="currentColor">Fret ${base}</text>`;
    svg += GUITAR_STRINGS.map((name, s) => `<text x="${30 + s * 28}" y="${bottom + 20}" text-anchor="middle" fill="currentColor">${name}</text>`).join('');
    svg += '</svg>';
    diagram.innerHTML = svg;
    const notes = new Map(chordNotes(root, quality).map(name => [pitchOf(name), name]));
    const names = [...notes.values()].some(name => name.includes('b')) ? keyNames.flat : keyNames.sharp;
    piano.innerHTML = Array.from({ length: 24 }, (_, i) => {
      const name = names[i % 12], note = notes.get(i % 12);
      const black = [1, 3, 6, 8, 10].includes(i % 12);
      return `<button class="piano-key ${black ? 'black' : ''} ${note ? 'active' : ''}" data-semitone="${i}" aria-label="${name}${4 + Math.floor(i / 12)}${note ? ', chord note' + (note === name ? '' : ' ' + note) : ''}">${note || ''}</button>`;
    }).join('');
    piano.querySelectorAll('.piano-key').forEach(key => key.addEventListener('click', () => playTone(261.63 * 2 ** (Number(key.dataset.semitone) / 12), 0.35)));
    status.textContent = `${title} — notes ${[...notes.values()].join(' ')}. Frets from the low E string: ${position}. Tap a piano key to hear it.`;
  };
  rootSelect.addEventListener('change', render);
  qualitySelect.addEventListener('change', render);
  rootSelect.value = 'C';
  render();
}
function mountLogicGates(host) {
  host.innerHTML = `<div class="widget-panel">
    <label>Gate <select data-gate aria-label="Gate"><option>AND</option><option>OR</option><option>XOR</option><option>NAND</option><option>NOR</option><option>XNOR</option><option>NOT</option></select></label>
    <div class="widget-controls"><button class="button secondary-button" data-a>A = 0</button><button class="button secondary-button" data-b>B = 0</button></div>
    <div class="gate-diagram"></div>
    <table class="gate-table"><thead><tr><th>A</th><th>B</th><th>Output</th></tr></thead><tbody></tbody></table>
    <p role="status"></p></div>`;
  const gateSelect = host.querySelector('[data-gate]');
  const aButton = host.querySelector('[data-a]');
  const bButton = host.querySelector('[data-b]');
  const diagram = host.querySelector('.gate-diagram');
  const tbody = host.querySelector('.gate-table tbody');
  const status = host.querySelector('[role=status]');
  let a = 0, b = 0;
  const evaluate = (gate, x, y) => {
    switch (gate) {
      case 'AND': return x & y;
      case 'OR': return x | y;
      case 'XOR': return x ^ y;
      case 'NAND': return 1 - (x & y);
      case 'NOR': return 1 - (x | y);
      case 'XNOR': return 1 - (x ^ y);
      case 'NOT': return 1 - x;
      default: return 0;
    }
  };
  // Body outline and the x position of its tip. The bodies are 90 high around y = 85.
  const bodies = {
    and: ['M90 40 L135 40 A45 45 0 0 1 135 130 L90 130 Z', 180],
    or: ['M85 40 Q110 85 85 130 L112 130 Q155 130 180 85 Q155 40 112 40 Z', 180],
    not: ['M95 40 L95 130 L170 85 Z', 170],
  };
  const render = () => {
    const gate = gateSelect.value;
    aButton.textContent = 'A = ' + a;
    bButton.textContent = 'B = ' + b;
    bButton.disabled = gate === 'NOT';
    const out = evaluate(gate, a, b);
    const curved = gate.endsWith('OR'), exclusive = gate.startsWith('X'), inverted = gate.startsWith('N') || gate === 'XNOR';
    const [path, tip] = bodies[gate === 'NOT' ? 'not' : curved ? 'or' : 'and'];
    const inputs = gate === 'NOT' ? [[a, 85, 95]] : [[a, 60], [b, 110]].map(([value, y]) => [value, y, exclusive ? 80.6 : curved ? 93.6 : 90]);
    diagram.innerHTML = `<svg viewBox="0 0 260 170" role="img" aria-label="${gate} gate, ${gate === 'NOT' ? `input ${a}` : `inputs ${a} and ${b}`}, output ${out}">
      ${inputs.map(([value, y, end]) => `<line x1="30" y1="${y}" x2="${end}" y2="${y}" stroke="currentColor"/>
      <circle data-input cx="20" cy="${y}" r="10" fill="${value ? '#d3f578' : 'none'}" stroke="currentColor"/><text x="20" y="${y + 5}" text-anchor="middle" font-size="14" fill="${value ? '#101512' : 'currentColor'}">${value}</text>`).join('')}
      <path data-body d="${path}" fill="none" stroke="currentColor"/>
      ${exclusive ? '<path data-extra d="M72 40 Q97 85 72 130" fill="none" stroke="currentColor"/>' : ''}
      ${inverted ? `<circle data-bubble cx="${tip + 7}" cy="85" r="7" fill="none" stroke="currentColor"/>` : ''}
      <line x1="${tip + (inverted ? 14 : 0)}" y1="85" x2="238" y2="85" stroke="currentColor"/><circle data-output cx="248" cy="85" r="10" fill="${out ? '#d3f578' : 'none'}" stroke="currentColor"/><text x="248" y="90" text-anchor="middle" font-size="14" fill="${out ? '#101512' : 'currentColor'}">${out}</text></svg>`;
    const rows = gate === 'NOT' ? [[0], [1]] : [[0, 0], [0, 1], [1, 0], [1, 1]];
    tbody.innerHTML = rows.map(([x, y]) => `<tr><td>${x}</td><td>${gate === 'NOT' ? '—' : y}</td><td>${evaluate(gate, x, y || 0)}</td></tr>`).join('');
    status.textContent = `${gate}(${a}${gate === 'NOT' ? '' : ', ' + b}) = ${out}`;
  };
  aButton.addEventListener('click', () => { a = 1 - a; render(); });
  bButton.addEventListener('click', () => { b = 1 - b; render(); });
  gateSelect.addEventListener('change', render);
  render();
}
function mountFakeTerminal(host) {
  host.innerHTML = `<div class="widget-panel"><pre class="terminal-out" aria-live="polite"></pre>
    <label>Shell <input type="text" data-cmd autocomplete="off" spellcheck="false" placeholder="Type help and press Enter"></label></div>`;
  const out = host.querySelector('.terminal-out');
  const input = host.querySelector('[data-cmd]');
  const home = '/home/ada';
  let cwd = home;
  const history = [];
  let historyIndex = -1;
  // The full path of a folder as it is typed: ~ is the home folder, .. the one above, . the same one.
  const folder = typed => {
    const parts = [];
    for (const part of (/^~(\/|$)/.test(typed) ? home + typed.slice(1) : typed.startsWith('/') ? typed : `${cwd}/${typed}`).split('/')) {
      if (part === '..') parts.pop(); else if (part && part !== '.') parts.push(part);
    }
    return '/' + parts.join('/');
  };
  const print = text => { out.append(text + '\n'); out.scrollTop = out.scrollHeight; };
  print('LocalKit shell (simulated). Type "help" for commands.');
  const run = raw => {
    const line = raw.trim();
    print('$ ' + line);
    if (!line) return;
    history.unshift(line);
    historyIndex = -1;
    const [command, ...args] = line.split(/\s+/);
    const arg = args.join(' ');
    switch (command) {
      case 'help': print('Commands: help, echo, date, whoami, pwd, ls, cd, clear, about, exit'); break;
      case 'echo': print(arg); break;
      case 'date': print(new Date().toString()); break;
      case 'whoami': print('ada'); break;
      case 'pwd': print(cwd); break;
      case 'ls': print('documents  music  pictures  projects.txt'); break;
      case 'cd': cwd = folder(arg || '~'); print(''); break;
      case 'clear': out.textContent = ''; break;
      case 'about': print('A harmless fake terminal that runs entirely in this tab.'); break;
      case 'exit': print('There is no escape. (The tab stays open.)'); break;
      case 'sudo': print('ada is not in the sudoers file. This incident will be reported to the log.'); break;
      default: print(`bash: ${command}: command not found`);
    }
  };
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') { run(input.value); input.value = ''; }
    else if (event.key === 'ArrowUp') { event.preventDefault(); if (historyIndex < history.length - 1) { historyIndex++; input.value = history[historyIndex] || ''; } }
    else if (event.key === 'ArrowDown') { event.preventDefault(); if (historyIndex > 0) { historyIndex--; input.value = history[historyIndex]; } else { historyIndex = -1; input.value = ''; } }
  });
  input.focus();
}
function mountSnake(host) {
  host.innerHTML = `<div class="widget-panel"><canvas class="snake-board" width="400" height="400" role="img" aria-label="Snake game board"></canvas>
    <div class="widget-controls"><button class="button primary-button" data-restart>Restart</button><button class="button secondary-button" data-pause>Pause</button></div>
    <div class="dpad"><button data-dir="up" aria-label="Up">↑</button><button data-dir="left" aria-label="Left">←</button><button data-dir="down" aria-label="Down">↓</button><button data-dir="right" aria-label="Right">→</button></div>
    <p role="status">Arrow keys or WASD. Eat the dots.</p></div>`;
  const canvas = host.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const status = host.querySelector('[role=status]');
  const cell = 20, cells = 20;
  let snake, food, direction, pending, score, timer = null, alive = false;
  const placeFood = () => { do { food = { x: Math.floor(Math.random() * cells), y: Math.floor(Math.random() * cells) }; } while (snake.some(part => part.x === food.x && part.y === food.y)); };
  const reset = () => {
    snake = [{ x: 10, y: 10 }, { x: 9, y: 10 }, { x: 8, y: 10 }];
    direction = { x: 1, y: 0 };
    pending = direction;
    score = 0;
    placeFood();
    alive = true;
    draw();
    status.textContent = 'Score 0';
  };
  const draw = () => {
    ctx.fillStyle = '#101512';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#f2ada6';
    ctx.beginPath();
    ctx.arc(food.x * cell + cell / 2, food.y * cell + cell / 2, cell * 0.36, 0, Math.PI * 2);
    ctx.fill();
    snake.forEach((part, i) => {
      ctx.fillStyle = i === 0 ? '#d3f578' : '#87d8d2';
      ctx.fillRect(part.x * cell + 1, part.y * cell + 1, cell - 2, cell - 2);
    });
  };
  const step = () => {
    direction = pending;
    const head = { x: snake[0].x + direction.x, y: snake[0].y + direction.y };
    if (head.x < 0 || head.y < 0 || head.x >= cells || head.y >= cells || snake.some(part => part.x === head.x && part.y === head.y)) {
      alive = false;
      clearInterval(timer);
      timer = null;
      status.textContent = `Game over. Score ${score}. Restart to play again.`;
      playTone(180, 0.25);
      return;
    }
    snake.unshift(head);
    if (head.x === food.x && head.y === food.y) {
      score += 10;
      playTone(880, 0.05);
      if (snake.length === cells * cells) {
        alive = false;
        clearInterval(timer);
        timer = null;
        draw();
        status.textContent = `You filled the board. Score ${score}. Restart to play again.`;
        return;
      }
      placeFood();
    }
    else snake.pop();
    status.textContent = 'Score ' + score;
    draw();
  };
  const startLoop = () => { if (!timer) timer = setInterval(step, 130); };
  const setDirection = (x, y) => { if (!alive) reset(); if (direction.x !== -x || direction.y !== -y) pending = { x, y }; startLoop(); };
  const onKey = event => {
    const map = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0] };
    const dir = map[event.key] || map[event.key.toLowerCase()];
    if (!dir || event.ctrlKey || event.metaKey || event.altKey || layerOpen() || ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) return;
    event.preventDefault();
    if (!alive && event.repeat) return;
    setDirection(dir[0], dir[1]);
  };
  document.addEventListener('keydown', onKey);
  host.querySelectorAll('[data-dir]').forEach(button => button.addEventListener('click', () => {
    const dirs = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
    const [x, y] = dirs[button.dataset.dir];
    setDirection(x, y);
  }));
  host.querySelector('[data-restart]').addEventListener('click', () => { reset(); startLoop(); });
  host.querySelector('[data-pause]').addEventListener('click', () => { if (timer) { clearInterval(timer); timer = null; status.textContent = `Paused. Score ${score}.`; } else if (alive) startLoop(); });
  reset();
  return () => { clearInterval(timer); document.removeEventListener('keydown', onKey); };
}
function mountMinesweeper(host) {
  host.innerHTML = `<div class="widget-panel">
    <label>Difficulty <select data-diff aria-label="Difficulty"><option value="9,9,10">Easy 9×9</option><option value="16,16,40">Medium 16×16</option><option value="16,30,99">Expert 16×30</option></select></label>
    <div class="widget-controls"><button class="button primary-button" data-new>New game</button><button type="button" class="button secondary-button" data-flags aria-pressed="false">Place flags</button></div>
    <p data-clock></p><p role="status"></p><div class="mine-grid" role="grid" aria-label="Minesweeper board"></div>
    <p>Click or tap reveals. Right-click flags, or turn on “Place flags” to flag with every click or tap. On the keyboard, arrow keys move, Enter or Space does what a click does, and F flags.</p></div>`;
  const grid = host.querySelector('.mine-grid');
  const clock = host.querySelector('[data-clock]');
  const status = host.querySelector('[role=status]');
  const diffSelect = host.querySelector('[data-diff]');
  const flagging = host.querySelector('[data-flags]');
  let wide = 9, tall = 9, mines = 10, board = [], revealed = 0, flags = 0, over = false, startedAt = 0, timer = null, placed = false, current = 0;
  const neighbors = (x, y) => {
    const list = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < wide && ny < tall) list.push(ny * wide + nx);
    }
    return list;
  };
  // The clock is kept apart from the status, which screen readers read out at every change.
  const seconds = () => startedAt ? Math.floor((Date.now() - startedAt) / 1000) : 0;
  const showClock = () => { clock.textContent = `${mines - flags} mines left · ${seconds()}s`; };
  const newGame = () => {
    [wide, tall, mines] = diffSelect.value.split(',').map(Number);
    board = Array.from({ length: wide * tall }, () => ({ mine: false, open: false, flagged: false, count: 0 }));
    placed = false;
    revealed = 0; flags = 0; over = false;
    current = 0;
    startedAt = 0;
    clearInterval(timer);
    timer = setInterval(() => { if (!over) showClock(); }, 500);
    grid.style.setProperty('--cols', wide);
    // The small board fits on a phone. The others are scrolled there, with cells that a finger can hit.
    grid.style.setProperty('--least', wide > 9 ? '34px' : '24px');
    render();
    showClock();
    status.textContent = `${mines} mines. Click a cell.`;
  };
  const describe = cell => cell.open ? (cell.mine ? 'mine' : cell.count ? `${cell.count} ${cell.count === 1 ? 'mine' : 'mines'} nearby` : 'empty') : cell.flagged ? 'flagged' : 'hidden';
  // Only one cell is in the Tab order. Arrow keys move from there.
  const render = () => {
    const focused = grid.contains(document.activeElement);
    const cells = board.map((cell, i) => `<button type="button" class="mine-cell ${cell.open ? 'open' : ''}" data-index="${i}" role="gridcell" tabindex="${i === current ? 0 : -1}" aria-label="Row ${Math.floor(i / wide) + 1}, column ${i % wide + 1}, ${describe(cell)}">${cell.open ? (cell.mine ? '✸' : cell.count || '') : cell.flagged ? '⚑' : ''}</button>`);
    grid.innerHTML = Array.from({ length: tall }, (_, y) => `<div role="row" style="display:contents">${cells.slice(y * wide, (y + 1) * wide).join('')}</div>`).join('');
    if (focused) grid.querySelector(`[data-index="${current}"]`).focus({ preventScroll: true });
  };
  const goTo = index => {
    grid.querySelector(`[data-index="${current}"]`).tabIndex = -1;
    current = index;
    const cell = grid.querySelector(`[data-index="${current}"]`);
    cell.tabIndex = 0;
    cell.focus();
  };
  showFocused(grid);
  const cellOf = event => event.target.closest('.mine-cell');
  grid.addEventListener('focusin', event => { const cell = cellOf(event); if (cell && Number(cell.dataset.index) !== current) goTo(Number(cell.dataset.index)); });
  grid.addEventListener('click', event => { const cell = cellOf(event); if (cell) { goTo(Number(cell.dataset.index)); if (flagging.getAttribute('aria-pressed') === 'true') toggleFlag(current); else reveal(current); } });
  grid.addEventListener('contextmenu', event => { const cell = cellOf(event); if (cell) { event.preventDefault(); goTo(Number(cell.dataset.index)); toggleFlag(current); } });
  grid.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey || !cellOf(event)) return;
    const x = current % wide, y = Math.floor(current / wide);
    const moves = { ArrowLeft: [x - 1, y], ArrowRight: [x + 1, y], ArrowUp: [x, y - 1], ArrowDown: [x, y + 1], Home: [0, y], End: [wide - 1, y] };
    if (moves[event.key]) {
      event.preventDefault();
      const [nx, ny] = moves[event.key];
      if (nx >= 0 && ny >= 0 && nx < wide && ny < tall) goTo(ny * wide + nx);
    } else if (event.key.toLowerCase() === 'f') { event.preventDefault(); if (!event.repeat) toggleFlag(current); }
  });
  const placeMines = safeIndex => {
    const excluded = new Set([safeIndex, ...neighbors(safeIndex % wide, Math.floor(safeIndex / wide))]);
    const candidates = board.map((cell, i) => i).filter(i => !excluded.has(i));
    // Cells with a flag get a mine only when the others are not enough.
    const free = candidates.filter(i => !board[i].flagged), flagged = candidates.filter(i => board[i].flagged);
    for (let left = mines; left > 0; left--) {
      const cells = free.length ? free : flagged;
      board[cells.splice(Math.floor(Math.random() * cells.length), 1)[0]].mine = true;
    }
    board.forEach((cell, i) => { cell.count = neighbors(i % wide, Math.floor(i / wide)).filter(n => board[n].mine).length; });
    placed = true;
  };
  const reveal = index => {
    if (over || board[index].open || board[index].flagged) return;
    if (!placed) { placeMines(index); startedAt = Date.now(); }
    if (board[index].mine) {
      over = true;
      board.forEach(cell => { if (cell.mine) cell.open = true; });
      render();
      status.textContent = 'Boom. New game to try again.';
      playTone(140, 0.3);
      return;
    }
    const stack = [index];
    while (stack.length) {
      const i = stack.pop();
      const cell = board[i];
      if (cell.open || cell.flagged || cell.mine) continue;
      cell.open = true;
      revealed++;
      if (cell.count === 0) stack.push(...neighbors(i % wide, Math.floor(i / wide)));
    }
    render();
    if (revealed === board.length - mines) {
      over = true;
      status.textContent = `Cleared in ${seconds()}s. You win.`;
      playTone(990, 0.15);
    } else status.textContent = `${board.length - mines - revealed} safe cells left.`;
  };
  const toggleFlag = index => {
    if (over || board[index].open) return;
    board[index].flagged = !board[index].flagged;
    flags += board[index].flagged ? 1 : -1;
    render();
    showClock();
    status.textContent = `${mines - flags} mines left.`;
  };
  host.querySelector('[data-new]').addEventListener('click', newGame);
  flagging.addEventListener('click', () => flagging.setAttribute('aria-pressed', flagging.getAttribute('aria-pressed') !== 'true'));
  diffSelect.addEventListener('change', newGame);
  newGame();
  return () => clearInterval(timer);
}
function mountGame2048(host) {
  host.innerHTML = `<div class="widget-panel"><div class="clock-face" data-score>Score 0</div>
    <div class="game2048" role="img"></div>
    <div class="widget-controls"><button class="button primary-button" data-new>New game</button><button class="button secondary-button" data-dir="left" aria-label="Left">←</button><button class="button secondary-button" data-dir="up" aria-label="Up">↑</button><button class="button secondary-button" data-dir="down" aria-label="Down">↓</button><button class="button secondary-button" data-dir="right" aria-label="Right">→</button></div>
    <p role="status">Arrow keys move tiles. Equal tiles merge.</p></div>`;
  const boardEl = host.querySelector('.game2048');
  const scoreEl = host.querySelector('[data-score]');
  const status = host.querySelector('[role=status]');
  let tiles = [], score = 0;
  const colors = { 2: '#3a4a44', 4: '#46685c', 8: '#f2a65a', 16: '#e07a3f', 32: '#f2ada6', 64: '#e0645a', 128: '#d3f578', 256: '#a5bcff', 512: '#87d8d2', 1024: '#c9e981', 2048: '#5335e8' };
  const addRandom = () => {
    const open = [];
    for (let i = 0; i < 16; i++) if (!tiles[i]) open.push(i);
    if (!open.length) return;
    tiles[open[Math.floor(Math.random() * open.length)]] = Math.random() < 0.9 ? 2 : 4;
  };
  const render = () => {
    boardEl.innerHTML = tiles.map(v => `<div class="tile2048" style="background:${v ? colors[v] || '#5335e8' : '#1b221e'};color:${v < 8 || v >= 2048 ? '#f3f6ef' : '#101512'}">${v || ''}</div>`).join('');
    boardEl.setAttribute('aria-label', '2048 board. ' + [0, 1, 2, 3].map(row => `Row ${row + 1}: ${tiles.slice(row * 4, row * 4 + 4).map(v => v || 'empty').join(', ')}.`).join(' '));
    scoreEl.textContent = 'Score ' + score;
  };
  const slide = line => {
    const compact = line.filter(v => v);
    const out = [];
    for (let i = 0; i < compact.length; i++) {
      if (compact[i] === compact[i + 1]) { out.push(compact[i] * 2); score += compact[i] * 2; i++; }
      else out.push(compact[i]);
    }
    while (out.length < 4) out.push(0);
    return out;
  };
  const move = dir => {
    const before = tiles.join(',');
    const next = [...tiles];
    for (let i = 0; i < 4; i++) {
      let line = [];
      for (let j = 0; j < 4; j++) {
        const index = dir === 'left' ? i * 4 + j : dir === 'right' ? i * 4 + (3 - j) : dir === 'up' ? j * 4 + i : (3 - j) * 4 + i;
        line.push(tiles[index]);
      }
      const moved = slide(line);
      for (let j = 0; j < 4; j++) {
        const index = dir === 'left' ? i * 4 + j : dir === 'right' ? i * 4 + (3 - j) : dir === 'up' ? j * 4 + i : (3 - j) * 4 + i;
        next[index] = moved[j];
      }
    }
    tiles = next;
    if (tiles.join(',') === before) return;
    addRandom();
    render();
    const full = tiles.every(v => v);
    const canMerge = tiles.some((v, idx) => v && ((idx % 4 < 3 && tiles[idx + 1] === v) || (idx < 12 && tiles[idx + 4] === v)));
    if (full && !canMerge) status.textContent = 'No moves left. New game to retry.';
    else if (tiles.some(v => v >= 2048)) status.textContent = 'You reached 2048. Keep going for a bigger score.';
  };
  const onKey = event => {
    const map = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
    if (!map[event.key] || event.ctrlKey || event.metaKey || event.altKey || layerOpen() || ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) return;
    event.preventDefault();
    move(map[event.key]);
  };
  document.addEventListener('keydown', onKey);
  host.querySelectorAll('[data-dir]').forEach(button => button.addEventListener('click', () => move(button.dataset.dir)));
  host.querySelector('[data-new]').addEventListener('click', () => { tiles = Array(16).fill(0); score = 0; addRandom(); addRandom(); status.textContent = 'Arrow keys move tiles. Equal tiles merge.'; render(); });
  host.querySelector('[data-new]').click();
  return () => document.removeEventListener('keydown', onKey);
}
function mountSubscriptions(host) {
  host.innerHTML = `<div class="widget-panel">
    <label>Name <input type="text" data-name placeholder="Music streaming"></label>
    <label>Cost <input type="number" data-cost min="0" step="0.01" placeholder="9.99"></label>
    <label>Every <select data-period>${Object.keys(PERIODS).map(period => `<option>${period}</option>`).join('')}</select></label>
    <div class="widget-controls"><button class="button primary-button" data-add>Add subscription</button></div>
    <p role="status"></p><ul class="subs-list"></ul></div>`;
  const nameInput = host.querySelector('[data-name]');
  const costInput = host.querySelector('[data-cost]');
  const periodSelect = host.querySelector('[data-period]');
  const listEl = host.querySelector('.subs-list');
  const status = host.querySelector('[role=status]');
  const key = 'widget:subscriptions';
  const draft = keepDraft('subscriptions-tracker', { name: nameInput, cost: costInput, period: periodSelect });
  const render = () => {
    const items = load(key, []);
    const yearly = items.reduce((sum, item) => sum + yearlyCost(item), 0);
    status.textContent = `${items.length} ${items.length === 1 ? 'subscription' : 'subscriptions'} · about ${(yearly / 12).toFixed(2)} per month (${yearly.toFixed(2)} per year).`;
    showRows(listEl, items.map((item, i) => `<li>${esc(item.name)} — ${item.cost.toFixed(2)} every ${esc(item.label)} <button class="button secondary-button" data-remove="${i}" aria-label="Remove ${rowName(item.name)}">Remove</button></li>`).join(''));
    listEl.querySelectorAll('[data-remove]').forEach((button, i) => button.addEventListener('click', () => {
      if (mayDelete('subscription', items[i].name) && !changeStored(key, [], stored => withoutEntry(stored, items[i], i))) status.textContent = 'The subscription was not removed. ' + saveProblem();
    }));
  };
  addOnEnter(host.querySelector('[data-add]'), [nameInput, costInput]);
  host.querySelector('[data-add]').addEventListener('click', () => {
    const name = nameInput.value.trim();
    const cost = Number(costInput.value);
    if (!name || !costInput.value || !(cost >= 0)) { status.textContent = 'Enter a name and a cost.'; return; }
    const label = periodSelect.value, periodsPerYear = PERIODS[label];
    if (!changeStored(key, [], items => [...items, { name, cost, periodsPerYear, label }])) { status.textContent = 'The subscription was not added. ' + saveProblem(); return; }
    nameInput.value = '';
    costInput.value = '';
    draft.clear();
  });
  render();
  const endWatch = watchStored(key, render), endOlder = watchOlderTabs(host, key, [], listParts(({ name }) => name));
  return () => { draft.close(); endWatch(); endOlder(); };
}
function mountCalendarPlanner(host) {
  host.innerHTML = `<div class="widget-panel calendar-planner">
    <div><div class="widget-controls"><button class="button secondary-button" data-prev-month>‹ Prev</button><strong data-title></strong><button class="button secondary-button" data-next-month>Next ›</button></div>
    <div class="calendar-grid"></div></div>
    <div><label>Note for <span data-chosen></span> <textarea rows="3" data-note></textarea></label>
    <p role="status">Pick a day to add a note.</p></div></div>`;
  const grid = host.querySelector('.calendar-grid');
  const title = host.querySelector('[data-title]');
  const noteArea = host.querySelector('[data-note]');
  const status = host.querySelector('[role=status]');
  let today = localDate(), selected = today;
  let view = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const key = 'widget:calendar-notes';
  const unsaved = keepUnstored(key, () => { soon.flush(); return failed ? { day: selected, opened, text: noteArea.value } : undefined; });
  let notes = load(key, {}), opened = '', failed = false;
  // Marks today, the selected day and the days that have a note, without replacing the buttons, which could be in use.
  const mark = () => {
    grid.querySelectorAll('[data-day]').forEach(button => {
      const { day } = button.dataset;
      button.classList.toggle('today', day === today);
      button.classList.toggle('has-note', Boolean(notes[day]));
      if (notes[day]) button.setAttribute('aria-label', `${button.textContent}, has a note`); else button.removeAttribute('aria-label');
      button.classList.toggle('selected', day === selected);
      button.setAttribute('aria-pressed', day === selected);
      if (day === today) button.setAttribute('aria-current', 'date'); else button.removeAttribute('aria-current');
    });
    host.querySelector('[data-chosen]').textContent = new Date(selected + 'T12:00').toLocaleDateString(undefined, { dateStyle: 'full' });
  };
  const sayDay = () => { status.textContent = selected + (opened ? ' — has a note.' : '.'); };
  const select = day => {
    // A note that could not be stored stays in the box.
    if (noteArea.value !== opened && !store()) return;
    selected = day;
    opened = noteArea.value = notes[day] || '';
    sayDay();
    mark();
  };
  const render = () => {
    title.textContent = view.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const firstDay = new Date(view.getFullYear(), view.getMonth(), 1);
    const startOffset = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < startOffset; i++) cells.push('');
    for (let day = 1; day <= daysInMonth; day++) cells.push(day);
    grid.innerHTML = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<span class="cal-head">${d}</span>`).join('') + cells.map(cell => {
      if (!cell) return '<span></span>';
      return `<button class="cal-day" data-day="${localDate(new Date(view.getFullYear(), view.getMonth(), cell))}">${cell}</button>`;
    }).join('');
    grid.querySelectorAll('[data-day]').forEach(button => button.addEventListener('click', () => select(button.dataset.day)));
    mark();
  };
  host.querySelector('[data-prev-month]').addEventListener('click', () => { view = new Date(view.getFullYear(), view.getMonth() - 1, 1); render(); });
  host.querySelector('[data-next-month]').addEventListener('click', () => { view = new Date(view.getFullYear(), view.getMonth() + 1, 1); render(); });
  const store = () => {
    const day = selected, before = opened, mine = noteArea.value;
    const stored = changeStored(key, {}, all => {
      const note = mergeText(before, all[day] || '', mine), { [day]: _, ...others } = all;
      return note.trim() ? { ...others, [day]: note } : others;
    });
    if (!stored) { failed = true; status.textContent = 'The note was not saved. ' + saveProblem(); return false; }
    opened = notes[day] || '';
    if (opened && noteArea.value !== opened) noteArea.value = opened;
    if (failed) { failed = false; sayDay(); }
    return true;
  };
  const soon = saveSoon(store);
  noteArea.addEventListener('input', soon.later);
  noteArea.addEventListener('change', soon.flush);
  const endWatch = watchStored(key, () => {
    notes = load(key, {});
    mark();
    if (failed) soon.later();
    // Text that is being typed stays and is joined with the other text when it is stored.
    if (!soon.waiting && noteArea.value === opened) opened = noteArea.value = notes[selected] || '';
  });
  // The page can stay open over midnight.
  const newDay = () => { if (today !== localDate()) { today = localDate(); mark(); } };
  const timer = setInterval(newDay, 10000);
  document.addEventListener('visibilitychange', newDay);
  opened = noteArea.value = notes[selected] || '';
  if (unsaved.left) {
    ({ day: selected, opened, text: noteArea.value } = unsaved.left);
    view = new Date(selected + 'T12:00');
    failed = true;
    soon.later();
  }
  render();
  const endOlder = watchOlderTabs(host, key, {}, dayParts);
  return () => { clearInterval(timer); document.removeEventListener('visibilitychange', newDay); soon.close(); endWatch(); endOlder(); unsaved.close(); };
}
function mountDaysUntil(host) {
  host.innerHTML = `<div class="widget-panel">
    <label>Event name <input type="text" data-label value="Trip"></label>
    <label>Target date and time <input type="datetime-local" data-target></label>
    <div class="clock-face" data-face>—</div>
    <p role="status"></p><p role="alert" data-problem></p></div>`;
  const labelInput = host.querySelector('[data-label]');
  const targetInput = host.querySelector('[data-target]');
  const face = host.querySelector('[data-face]');
  const status = host.querySelector('[role=status]');
  let failed = false;
  const typed = () => ({ target: targetInput.value, label: labelInput.value });
  const unsaved = keepUnstored('widget:days-until', () => { soon.flush(); return failed ? typed() : undefined; });
  const saved = unsaved.left || load('widget:days-until', null);
  if (saved) { targetInput.value = saved.target || ''; labelInput.value = saved.label ?? 'Trip'; }
  const tick = () => {
    const target = new Date(targetInput.value).getTime();
    if (!targetInput.value || Number.isNaN(target)) { face.textContent = '—'; status.textContent = 'Set a future date to start the countdown.'; return; }
    const now = Date.now();
    const prefix = labelInput.value.trim() || 'Countdown';
    if (target <= now) { face.textContent = 'Now'; status.textContent = prefix + ' has arrived.'; return; }
    const { days, hours, minutes, seconds } = timeLeft(now, target);
    face.textContent = `${days}d ${hours}h ${minutes}m ${seconds}s`;
    status.textContent = `${prefix} is in ${days} ${days === 1 ? 'day' : 'days'}, ${hours} ${hours === 1 ? 'hour' : 'hours'}.`;
  };
  const problem = host.querySelector('[data-problem]');
  const soon = saveSoon(() => {
    failed = !save('widget:days-until', typed());
    problem.textContent = failed ? 'The countdown was not saved. ' + saveProblem() : '';
  });
  if (unsaved.left) soon.later();
  for (const input of [targetInput, labelInput]) {
    input.addEventListener('input', () => { soon.later(); tick(); });
    input.addEventListener('change', () => { soon.later(); soon.flush(); tick(); });
  }
  const timer = setInterval(tick, 1000);
  tick();
  return () => { clearInterval(timer); soon.close(); unsaved.close(); };
}
function mountBpmKey(host) {
  host.innerHTML = `<div class="widget-panel">
    <div class="clock-face" data-face>— BPM</div>
    <div class="widget-controls"><button class="button primary-button" data-tap>Tap tempo</button><button class="button secondary-button" data-reset>Reset taps</button></div>
    <label>Or analyze an audio file <input type="file" accept="${SOUNDS}"></label>
    <p role="status">Tap in rhythm, or load a track to estimate its BPM and musical key locally.</p></div>`;
  const face = host.querySelector('[data-face]');
  const status = host.querySelector('[role=status]');
  const taps = tapCounter();
  let latest = 0, controller = new AbortController();
  const readable = bpm => Math.abs(bpm - Math.round(bpm)) < 0.15 ? Math.round(bpm) : bpm.toFixed(1);
  host.querySelector('[data-tap]').addEventListener('click', () => {
    const { count, bpm } = taps.tap(performance.now());
    if (bpm) {
      face.textContent = Math.round(bpm) + ' BPM';
      status.textContent = count + ' taps';
      playTone(880, 0.06);
    } else status.textContent = 'Tap again…';
  });
  host.querySelector('[data-reset]').addEventListener('click', () => { taps.clear(); face.textContent = '— BPM'; status.textContent = 'Taps cleared.'; });
  onFiles(host.querySelector('input[type=file]'), async ([file]) => {
    const run = ++latest;
    controller.abort();
    controller = new AbortController();
    const turns = { signal: controller.signal };
    status.textContent = 'Analyzing…';
    try {
      const decoded = await openSound(await file.arrayBuffer());
      const mono = async rate => {
        const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * rate), rate);
        const source = offline.createBufferSource();
        source.buffer = decoded;
        source.connect(offline.destination);
        source.start();
        return (await offline.startRendering()).getChannelData(0);
      };
      const tempo = await inTurns(tempoSteps(await mono(11025), 11025), turns);
      // The notes are read at the full rate: a lower one folds high tones onto wrong notes.
      const { chroma, all } = await inTurns(toneSteps(await mono(decoded.sampleRate), decoded.sampleRate), turns);
      // Next to nothing between 50 and 4000 Hz is no note.
      const key = chroma.reduce((sum, value) => sum + value, 0) > all * 0.005 ? estimateKey(chroma) : null;
      if (run !== latest) return;
      face.textContent = tempo ? readable(tempo) + ' BPM' : '— BPM';
      const silent = !key && Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i)).every(channel => channel.every(value => value === 0));
      status.textContent = !key ? (silent ? 'No sound was found in this file.' : `No ${tempo ? '' : 'beat or '}key was found in this file.`) : `${tempo ? '' : 'No beat was found. '}Estimated key: ${key.key} (match ${Math.max(0, Math.round(key.match * 100))}%). Estimates from a short or noisy clip can be off, and a tempo can read as half or double.`;
    } catch {
      const reason = await whyUnread(file, 'Could not decode that audio file.');
      if (run === latest) { face.textContent = '— BPM'; status.textContent = reason; }
    }
  }, { keep: true });
  return () => { latest++; controller.abort(); };
}
function mountColorblind(host) {
  host.innerHTML = `<div class="widget-panel">
    <label>Image <input type="file" accept="${PICTURES}"></label>
    <label>Vision <select data-vision aria-label="Vision">${['Normal', ...Object.keys(VISION)].map(name => `<option>${name}</option>`).join('')}</select></label>
    <div class="simulate-pair"><canvas data-original role="img" aria-label="Original image"></canvas><canvas data-simulated role="img" aria-label="Simulated image"></canvas></div>
    <p role="status">Upload an image to simulate color-vision deficiency.</p></div>`;
  const original = host.querySelector('[data-original]');
  const simulated = host.querySelector('[data-simulated]');
  const select = host.querySelector('[data-vision]');
  const status = host.querySelector('[role=status]');
  let sourceImage = null;
  const draw = () => {
    if (!sourceImage) return;
    const maxWidth = 480;
    const scale = Math.min(1, maxWidth / sourceImage.width);
    const width = Math.max(1, Math.round(sourceImage.width * scale)), height = Math.max(1, Math.round(sourceImage.height * scale));
    for (const canvas of [original, simulated]) { canvas.width = width; canvas.height = height; }
    const octx = original.getContext('2d', { willReadFrequently: true });
    drawSmooth(octx, sourceImage, 0, 0, width, height);
    const sctx = simulated.getContext('2d', { willReadFrequently: true });
    drawSmooth(sctx, sourceImage, 0, 0, width, height);
    if (select.value !== 'Normal') {
      const image = sctx.getImageData(0, 0, width, height);
      simulateVision(image.data, select.value);
      sctx.putImageData(image, 0, 0);
    }
    status.textContent = 'Simulating: ' + select.value + (select.value === 'Normal' ? ' (unchanged)' : '');
  };
  const openPicture = fileOpener(async file => {
    try { return await pictureOf(file, { side: 480 }); }
    catch (error) { throw new Error(reasonOf(error) + (sourceImage ? ' The previous image is still shown.' : '')); }
  }, message => { status.textContent = message; });
  onFiles(host.querySelector('input[type=file]'), async ([file]) => {
    const picture = await openPicture(file);
    if (!picture) return;
    sourceImage?.close?.();
    sourceImage = picture;
    draw();
  }, { keep: true });
  select.addEventListener('change', draw);
  return () => { openPicture.close(); sourceImage?.close?.(); sourceImage = null; };
}
function mountGifEditor(host) {
  host.innerHTML = `<div class="widget-panel gif-editor gif-studio">
    <div class="editor-menubar" data-menubar>
      <div class="menu"><button type="button" data-menu="File" aria-haspopup="true">File</button><div class="menu-list" hidden>
        <button type="button" data-menu-action="open-gif">Open GIF…</button>
        <button type="button" data-menu-action="add-frames">Add frames…</button>
        <button type="button" data-menu-action="export">Export GIF</button>
      </div></div>
      <div class="menu"><button type="button" data-menu="Edit" aria-haspopup="true">Edit</button><div class="menu-list" hidden>
        <button type="button" data-menu-action="reverse">Reverse frames</button>
        <button type="button" data-menu-action="pingpong">Ping-pong frames</button>
      </div></div>
      <div class="menu"><button type="button" data-menu="View" aria-haspopup="true">View</button><div class="menu-list" hidden>
        <button type="button" data-menu-action="playpause">Play / pause</button>
      </div></div>
      <span class="spacer"></span>
      <button type="button" class="button primary-button" data-export>Export GIF</button>
    </div>
    <div class="editor-contextbar">
      <button type="button" class="button secondary-button" data-playpause>Play</button>
      <span data-export-link></span>
    </div>
    <p role="status">Open a GIF to edit its frames, or add still images to build one.</p>
    <input type="file" accept="image/gif" data-gif-file hidden>
    <input type="file" accept="${PICTURES}" multiple data-add-frames hidden>
    <div class="gif-studio-layout">
      <aside class="gif-options">
        <section class="gif-card">
          <h4>Upload</h4>
          <button type="button" class="button primary-button" data-upload-gif>Open GIF</button>
          <button type="button" class="button secondary-button" data-upload-frames>Add frame images</button>
          <p class="muted">GIF, PNG, JPG or WebP stills become frames.</p>
        </section>
        <section class="gif-card">
          <h4>Size</h4>
          <label>Width (px) <input type="number" data-width min="16" placeholder="Auto"></label>
          <label>Height (px) <input type="number" data-height min="16" placeholder="Auto"></label>
          <button type="button" class="button secondary-button" data-apply-width>Resize frames</button>
        </section>
        <section class="gif-card">
          <h4>Frame delay</h4>
          <label>FPS <select data-fps><option value="5">5 fps</option><option value="10" selected>10 fps</option><option value="15">15 fps</option><option value="20">20 fps</option><option value="25">25 fps</option><option value="50">50 fps</option></select></label>
          <label>All delays (ms) <input type="number" data-all-delay value="100" min="${SHORTEST_DELAY}" max="${LONGEST_DELAY}"></label>
          <button type="button" class="button secondary-button" data-apply-delay>Apply to all frames</button>
        </section>
        <section class="gif-card">
          <h4>Loop</h4>
          <label class="switch"><input type="checkbox" data-loop checked><span></span> Loop animation</label>
          <label>Repetitions <input type="number" data-loop-count value="0" min="0" max="${MOST_REPEATS}"></label>
          <p class="muted">0 means loop forever, 1 plays it twice.</p>
        </section>
        <section class="gif-card">
          <h4>Effects</h4>
          <button type="button" class="button secondary-button" data-reverse>Reverse frames</button>
          <button type="button" class="button secondary-button" data-pingpong>Ping-pong frames</button>
        </section>
      </aside>
      <div class="gif-main-col">
        <div class="gif-stage"><canvas data-preview width="320" height="240" role="img" aria-label="GIF animation preview"></canvas></div>
        <h4 class="gif-frames-title">Frames</h4>
        <div class="filmstrip" role="list" aria-label="GIF frames"></div>
      </div>
    </div>
    <style>
      .gif-studio .gif-stage { display: grid; place-items: center; background: #10130f; border: 1px solid var(--border); border-radius: 10px; padding: 14px; max-height: calc(54 * var(--vh)); overflow: auto; }
      .gif-studio [data-preview] { max-width: 100%; height: auto; }
      .gif-studio canvas[data-preview], .gif-studio .frame-card canvas { background: repeating-conic-gradient(#7d827d 0% 25%, #989d98 0% 50%) 0 0 / 16px 16px; }
      .gif-studio .frame-card canvas { max-height: 218px; object-fit: contain; }
      .gif-studio .filmstrip { flex-wrap: nowrap; overflow-x: auto; padding-bottom: 6px; }
      .gif-studio .gif-studio-layout { display: grid; grid-template-columns: 250px minmax(0, 1fr); gap: 12px; align-items: start; }
      .gif-studio .gif-options { display: flex; flex-direction: column; gap: 12px; }
      .gif-studio .gif-card { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 12px; display: grid; gap: 8px; }
      .gif-studio .gif-card h4 { margin: 0; }
      .gif-studio .gif-card label:not(.switch) { display: grid; gap: 4px; }
      .gif-studio .gif-card .button { justify-content: center; }
      .gif-studio .gif-frames-title { margin: 14px 0 6px; }
      .gif-studio .menu { position: relative; }
      .gif-studio .menu > button { background: none; border: 0; color: inherit; padding: 6px 7px; border-radius: 6px; cursor: pointer; font: inherit; }
      .gif-studio .menu > button:hover { background: var(--rail); }
      .gif-studio .menu-list { position: absolute; top: calc(100% + 2px); left: 0; min-width: 200px; background: var(--panel); border: 1px solid var(--border); border-radius: 8px; box-shadow: 0 10px 30px rgba(0,0,0,.4); padding: 4px; z-index: 60; display: flex; flex-direction: column; }
      .gif-studio .menu-list[hidden] { display: none; }
      .gif-studio .menu-list button { display: block; width: 100%; text-align: left; background: none; border: 0; color: inherit; padding: 7px 10px; border-radius: 6px; cursor: pointer; font: inherit; }
      .gif-studio .menu-list button:hover { background: var(--rail); }
      .gif-studio .spacer { flex: 1; }
      @media (max-width: 900px) { .gif-studio .gif-studio-layout { grid-template-columns: minmax(0, 1fr); } }
    </style>
  </div>`;
  const preview = host.querySelector('[data-preview]');
  const pctx = preview.getContext('2d');
  const filmstrip = host.querySelector('.filmstrip');
  const status = host.querySelector('[role=status]');
  const playButton = host.querySelector('[data-playpause]');
  let frames = [], playing = false, playIndex = 0, playTimer = null;
  // On a narrow page the animation comes before the panels, so that it is in view together with its Play button. Without
  // frames the panels come first, because Open GIF is there. The elements themselves are moved, so Tab goes the same way.
  const narrow = matchMedia('(max-width: 900px)'), options = host.querySelector('.gif-options'), animation = host.querySelector('.gif-main-col');
  const arrange = () => {
    const [first, last] = narrow.matches && frames.length ? [animation, options] : [options, animation], { scrollLeft } = filmstrip;
    if (!first.previousElementSibling) return;
    // The part with the focus stays in the page. Outside of it a field would lose the focus, and in some browsers what was typed.
    if (first.contains(document.activeElement)) first.parentElement.append(last); else first.parentElement.prepend(first);
    filmstrip.scrollLeft = scrollLeft;
  };
  // Brings the animation of an opened file into view with the Play button above it. Browsers would hold the panels still
  // on the screen, which have just moved below it.
  const showAnimation = () => {
    if (!narrow.matches) return;
    const { style } = options.parentElement;
    style.overflowAnchor = 'none';
    requestAnimationFrame(() => requestAnimationFrame(() => { style.overflowAnchor = ''; }));
    for (const part of [preview.parentElement, playButton]) part.scrollIntoView({ block: 'nearest' });
  };
  narrow.addEventListener('change', arrange);
  let round = 0; // how often the animation has started again
  let typing = false; // whether the number of repetitions is being typed, so that half a number does not end the animation
  let controller = new AbortController();
  let gifs = 0; // counts opened GIFs: pictures chosen before that belong to the frames that are gone
  let turn = Promise.resolve(); // pictures are added in the order they were chosen, after a GIF chosen before them
  const links = fileLinks(), result = fileOffer(links, host.querySelector('[data-export-link]'));
  const stopPlay = () => { playing = false; clearTimeout(playTimer); playButton.textContent = 'Play'; };
  const contextOf = canvas => canvas.getContext('2d', { willReadFrequently: true }); // of a frame: saving and exporting read it
  const drawFrame = index => {
    const frame = frames[index];
    if (!frame) return;
    preview.width = frame.canvas.width;
    preview.height = frame.canvas.height;
    pctx.clearRect(0, 0, preview.width, preview.height);
    pctx.drawImage(frame.canvas, 0, 0);
  };
  // As in the exported file: -1 plays the animation once, 0 without end, 1 twice.
  const repeats = () => host.querySelector('[data-loop]').checked ? Math.min(MOST_REPEATS, Math.max(0, Math.round(Number(host.querySelector('[data-loop-count]').value)) || 0)) : -1;
  const rewind = () => { playIndex = round = 0; };
  for (const type of ['input', 'change']) host.querySelector('[data-loop-count]').addEventListener(type, () => { typing = type === 'input'; });
  const stepPlay = () => {
    if (!playing || !frames.length) return;
    if (playIndex >= frames.length) playIndex = 0;
    drawFrame(playIndex);
    const delay = frames[playIndex].delay;
    playIndex++;
    if (playIndex >= frames.length) {
      const most = repeats();
      if (most && round >= most && !typing) { rewind(); stopPlay(); return; }
      playIndex = 0;
      round++;
    }
    playTimer = setTimeout(stepPlay, delay);
  };
  const startPlay = () => { if (!frames.length) return; clearTimeout(playTimer); playing = true; playButton.textContent = 'Pause'; stepPlay(); };
  const countOf = number => `${number} frame${number === 1 ? '' : 's'}`;
  // Called after every change of the frames.
  const summary = () => {
    result.clear();
    const total = frames.reduce((sum, f) => sum + f.delay, 0);
    status.textContent = frames.length ? `${countOf(frames.length)} · ${frames[0].canvas.width}×${frames[0].canvas.height} · ${(total / 1000).toFixed(1)}s loop` : 'No frames yet.';
  };
  let gifName = '', restored; // `restored` ends when the frames of the stored project are there
  const MOST_PIXELS = 5e8; // of all frames together after resizing: they take 2 GB
  const FIELDS = { fps: '[data-fps]', allDelay: '[data-all-delay]', loopCount: '[data-loop-count]', width: '[data-width]', height: '[data-height]' };
  const autosave = makeAutosaver('autosave-gif', {
    host, say: text => { status.textContent = text; },
    capture: file => ({
      files: frames.map(({ canvas }) => file('frame', canvas, canvasFile(canvas))), delays: frames.map(frame => frame.delay), name: gifName,
      ...Object.fromEntries(Object.entries(FIELDS).map(([name, sel]) => [name, host.querySelector(sel).value])), loop: host.querySelector('[data-loop]').checked,
    }),
    title: ({ delays = [], name }) => delays.length ? `${name || 'Animation'}, ${countOf(delays.length)}` : '',
    restore: (state, session) => restored = (async () => {
      const list = state.delays || [], found = new Map(); // a frame can be there more than once
      const own = ++gifs;
      controller.abort();
      stopPlay();
      frames = [];
      renderFilmstrip();
      status.textContent = 'Opening your autosaved GIF…';
      for (let i = 0; i < list.length; i++) {
        const name = state.files?.[i] || `gif-frame-${i}`;
        if (found.has(name)) continue;
        const blob = await session.file(name);
        const bitmap = blob && await createImageBitmap(blob).catch(() => null);
        if (session.stopped || own !== gifs) return;
        if (!bitmap) continue;
        const canvas = canvasOf(bitmap.width, bitmap.height);
        contextOf(canvas).drawImage(bitmap, 0, 0);
        bitmap.close();
        session.link(canvas, name);
        found.set(name, canvas);
      }
      frames = list.map((delay, i) => ({ canvas: found.get(state.files?.[i] || `gif-frame-${i}`), delay: shownDelay(delay ?? 100) })).filter(frame => frame.canvas);
      gifName = state.name || '';
      for (const [name, sel] of Object.entries(FIELDS)) if (state[name] != null) host.querySelector(sel).value = state[name];
      if (typeof state.loop === 'boolean') host.querySelector('[data-loop]').checked = state.loop;
      renderFilmstrip();
      if (frames.length) drawFrame(0); else pctx.clearRect(0, 0, preview.width, preview.height);
      const gone = list.length - frames.length;
      status.textContent = frames.length ? `Restored your autosaved GIF (${countOf(frames.length)}).${gone ? ` ${gone} more ${gone === 1 ? 'is' : 'are'} no longer stored.` : ''}` : 'The frames of your autosaved GIF are no longer stored. Open it again.';
    })(),
  });
  const addNote = text => { if (text) status.textContent = status.textContent.replace(/\.$/, '') + '. ' + text; }; // behind the summary
  // The delay typed into a field, in milliseconds. The field shows what is used.
  const delayIn = input => {
    const typed = Math.round(Number(input.value)) || 100;
    input.value = Math.min(LONGEST_DELAY, Math.max(SHORTEST_DELAY, typed));
    return { delay: Number(input.value), note: typed < SHORTEST_DELAY ? `Browsers slow shorter frames down to 100 ms, so ${SHORTEST_DELAY} ms is the shortest delay.` : '' };
  };
  // The strip is made again after each change. `focus` is the button that gets the focus then.
  const renderFilmstrip = focus => {
    filmstrip.innerHTML = frames.map((frame, i) => `<div class="frame-card" role="listitem" data-frame="${i}">
      <canvas></canvas>
      <label>Delay ms <input type="number" data-delay="${i}" value="${frame.delay}" min="${SHORTEST_DELAY}" max="${LONGEST_DELAY}"></label>
      <div class="widget-controls">
        <button type="button" class="button secondary-button" data-move="${i}" data-dir="-1" aria-label="Move frame ${i + 1} earlier">◀</button>
        <button type="button" class="button secondary-button" data-move="${i}" data-dir="1" aria-label="Move frame ${i + 1} later">▶</button>
        <button type="button" class="button secondary-button" data-duplicate="${i}" aria-label="Duplicate frame ${i + 1}">⧉</button>
        <button type="button" class="button secondary-button" data-delete="${i}" aria-label="Delete frame ${i + 1}">✕</button>
      </div>
      <small>Frame ${i + 1}</small></div>`).join('');
    frames.forEach((frame, i) => {
      const thumb = filmstrip.querySelector(`[data-frame="${i}"] canvas`), { width, height } = frame.canvas;
      // As wide as the card, or as high as a tall picture of a phone. The styles above have the same limit.
      const scale = Math.min(96 / width, 216 / height);
      thumb.width = Math.max(1, Math.round(width * scale));
      thumb.height = Math.max(1, Math.round(height * scale));
      drawSmooth(thumb.getContext('2d'), frame.canvas, 0, 0, thumb.width, thumb.height);
    });
    filmstrip.querySelectorAll('[data-delay]').forEach(input => input.addEventListener('change', () => {
      const { delay, note } = delayIn(input);
      frames[Number(input.dataset.delay)].delay = delay;
      summary();
      addNote(note);
    }));
    filmstrip.querySelectorAll('[data-move]').forEach(button => button.addEventListener('click', () => {
      const i = Number(button.dataset.move), j = i + Number(button.dataset.dir);
      if (j < 0 || j >= frames.length) return;
      [frames[i], frames[j]] = [frames[j], frames[i]];
      renderFilmstrip(`[data-move="${j}"][data-dir="${button.dataset.dir}"]`); drawFrame(0); summary();
    }));
    filmstrip.querySelectorAll('[data-duplicate]').forEach(button => button.addEventListener('click', () => {
      const i = Number(button.dataset.duplicate);
      const copy = canvasOf(frames[i].canvas.width, frames[i].canvas.height);
      contextOf(copy).drawImage(frames[i].canvas, 0, 0);
      frames.splice(i + 1, 0, { canvas: copy, delay: frames[i].delay });
      renderFilmstrip(`[data-duplicate="${i}"]`); summary();
    }));
    filmstrip.querySelectorAll('[data-delete]').forEach(button => button.addEventListener('click', () => {
      const i = Number(button.dataset.delete);
      frames.splice(i, 1);
      if (!frames.length) { stopPlay(); pctx.clearRect(0, 0, preview.width, preview.height); }
      renderFilmstrip(`[data-delete="${Math.min(i, frames.length - 1)}"]`); drawFrame(0); summary();
    }));
    arrange();
    if (focus) (filmstrip.querySelector(focus) || host.querySelector('[data-upload-gif]')).focus({ preventScroll: true });
    summary();
    autosave.schedule();
  };
  const frameCanvas = (bitmap, targetW, targetH) => {
    const canvas = canvasOf(targetW, targetH);
    const fctx = contextOf(canvas);
    const scale = Math.min(targetW / bitmap.width, targetH / bitmap.height);
    const w = bitmap.width * scale, h = bitmap.height * scale, left = (targetW - w) / 2, top = (targetH - h) / 2;
    drawSmooth(fctx, bitmap, left, top, w, h);
    // A GIF holds solid and clear pixels only, so shadows and soft edges are mixed with white. The bars beside a picture of
    // another shape become white, and stay clear beside a picture that has clear parts itself. GIF Maker does the same.
    const inner = [Math.ceil(left), Math.ceil(top), Math.max(1, Math.floor(w) - 1), Math.max(1, Math.floor(h) - 1)];
    if (hasClearPixels(solidOnWhite(fctx.getImageData(...inner).data))) {
      const pixels = fctx.getImageData(0, 0, targetW, targetH);
      solidOnWhite(pixels.data);
      fctx.putImageData(pixels, 0, 0);
    } else {
      fctx.globalCompositeOperation = 'destination-over';
      fctx.fillStyle = '#ffffff';
      fctx.fillRect(0, 0, targetW, targetH);
      fctx.globalCompositeOperation = 'source-over';
    }
    return canvas;
  };
  // Goes through many frames and lets the page react now and then. Returns false when another GIF was opened meanwhile.
  const eachFrame = async (list, step) => {
    const own = gifs, pause = breather();
    let i = 0;
    for (const item of list) {
      step(item, i++);
      await pause();
      if (own !== gifs) return false;
    }
    return true;
  };
  // The frames of a chosen file, or null when another GIF was opened meanwhile. The media engine opens what is not a GIF.
  const framesOf = async (file, signal) => {
    const bytes = new Uint8Array(await file.arrayBuffer()), found = [];
    if (signal.aborted) return null;
    if (isGif(bytes)) {
      const { width, height, loop, cut, frames: list, pictures } = readGif(bytes);
      const complete = await eachFrame(pictures(), (data, i) => {
        const canvas = canvasOf(width, height);
        contextOf(canvas).putImageData(new ImageData(data, width, height), 0, 0);
        found.push({ canvas, delay: list[i].delay });
      });
      return complete ? { found, loop, cut } : null;
    }
    await engineTask([file], async job => {
      await job.exec(['-i', job.names[0], '-fps_mode', 'passthrough', 'frame-%04d.png']);
      const entries = (await job.ffmpeg.listDir('/')).filter(entry => /^frame-\d+\.png$/.test(entry.name)).sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        const bitmap = await createImageBitmap(new Blob([await job.ffmpeg.readFile(entry.name)], { type: 'image/png' }));
        const canvas = canvasOf(bitmap.width, bitmap.height);
        contextOf(canvas).drawImage(bitmap, 0, 0);
        bitmap.close();
        found.push({ canvas, delay: 100 });
      }
    }, { signal });
    return { found };
  };
  const openGif = async file => {
    const own = ++gifs;
    autosave.interrupt();
    status.textContent = 'Extracting frames…';
    stopPlay();
    try {
      controller.abort();
      controller = new AbortController();
      const opened = await framesOf(file, controller.signal);
      if (!opened || own !== gifs) return;
      if (!opened.found.length) throw new Error('It holds no picture.');
      autosave.startNew();
      gifName = file.name;
      frames = opened.found;
      if (opened.loop !== undefined) {
        host.querySelector('[data-loop]').checked = opened.loop !== null;
        host.querySelector('[data-loop-count]').value = opened.loop || 0;
      }
      renderFilmstrip();
      rewind();
      drawFrame(0);
      showAnimation();
      startPlay();
      if (opened.cut) addNote('The file ends too early, so frames may be missing.');
      autosave.flush();
    } catch (error) {
      if (own !== gifs) return;
      const resumed = autosave.resume(), now = gifs;
      await resumed;
      if (now === gifs) status.textContent = loadProblem(error) || 'Could not extract frames from that GIF. ' + reasonOf(error);
    }
  };
  const addPictures = async (files, own) => {
    if (own !== gifs) return;
    stopPlay();
    const failed = [], remarks = [], none = !frames.length;
    for (const file of files) {
      status.textContent = `Opening ${file.name}…`;
      let bitmap;
      try {
        bitmap = await pictureOf(file);
        if (own !== gifs) return;
        const { width, height } = frames[0]?.canvas || bitmap;
        const canvas = frameCanvas(bitmap, width, height);
        if (!frames.length) gifName = file.name;
        frames.push({ canvas, delay: frames.at(-1)?.delay || 100 });
        if (pictureNote(bitmap)) remarks.push(`${file.name}: ${pictureNote(bitmap)}`);
      } catch (error) {
        if (own !== gifs) return;
        failed.push({ name: file.name, reason: reasonOf(error) });
      } finally { bitmap?.close(); }
    }
    renderFilmstrip();
    if (frames.length) { rewind(); startPlay(); if (none) showAnimation(); }
    if (remarks.length) addNote(remarks.slice(0, 3).join(' '));
    const more = failed.length - 5;
    if (failed.length) addNote(`Could not add ${failed.slice(0, 5).map(({ name }) => name).join(', ')}${more > 0 ? ` and ${more} more` : ''}. ${failed.length === 1 ? failed[0].reason : 'These files may be damaged, or their format cannot be opened here.'}`);
    autosave.flush();
  };
  onFiles(host.querySelector('[data-gif-file]'), ([file]) => { turn = openGif(file); });
  onFiles(host.querySelector('[data-add-frames]'), files => {
    turn = Promise.all([turn, restored]).then(() => { const own = gifs; return addPictures(files, own); });
  });
  playButton.addEventListener('click', () => { if (playing) stopPlay(); else startPlay(); });
  host.querySelector('[data-apply-delay]').addEventListener('click', () => {
    const { delay, note } = delayIn(host.querySelector('[data-all-delay]'));
    frames.forEach(frame => { frame.delay = delay; });
    renderFilmstrip();
    addNote(note);
  });
  host.querySelector('[data-reverse]').addEventListener('click', () => { frames.reverse(); renderFilmstrip(); drawFrame(0); });
  host.querySelector('[data-pingpong]').addEventListener('click', () => {
    if (frames.length < 2) return;
    frames = [...frames, ...frames.slice(1, -1).reverse().map(frame => ({ canvas: frame.canvas, delay: frame.delay }))];
    renderFilmstrip(); summary();
  });
  let resizing = false;
  host.querySelector('[data-apply-width]').addEventListener('click', async () => {
    if (resizing) return;
    const [widthIn, heightIn] = ['width', 'height'].map(name => Math.round(Number(host.querySelector(`[data-${name}]`).value)));
    if (!frames.length) { status.textContent = 'Add frames first.'; return; }
    if (!widthIn && !heightIn) { status.textContent = 'Enter a width or a height in pixels. An empty one follows in proportion.'; return; }
    if ((widthIn && widthIn < 16) || (heightIn && heightIn < 16)) { status.textContent = 'Enter a width and a height of at least 16 pixels, or leave one of them empty.'; return; }
    const before = [...frames], resized = [];
    resizing = true;
    status.textContent = `Resizing ${countOf(before.length)}…`;
    try {
      const complete = await eachFrame(before, ({ canvas: old }) => {
        const w = widthIn || Math.max(1, Math.round(heightIn * old.width / old.height));
        const h = heightIn || Math.max(1, Math.round(widthIn * old.height / old.width));
        const canvas = canvasOf(w, h);
        if (w * h > old.width * old.height && w * h * before.length > MOST_PIXELS) throw new Error(`${w} × ${h} pixels are too much for ${countOf(before.length)}. Choose a smaller size or delete frames.`);
        drawSmooth(contextOf(canvas), old, 0, 0, w, h);
        resized.push(canvas);
      });
      if (!complete) return;
      if (before.length !== frames.length || before.some((frame, i) => frame !== frames[i])) { status.textContent = 'The frames were changed while they were being resized. Press Resize frames again.'; return; }
      frames = before.map(({ delay }, i) => ({ canvas: resized[i], delay }));
    } catch (error) { status.textContent = reasonOf(error); return; } finally { resizing = false; }
    renderFilmstrip(); drawFrame(0);
  });
  for (const name of ['loop', 'loop-count']) host.querySelector(`[data-${name}]`).addEventListener('input', result.clear);
  let exporting = false;
  host.querySelector('[data-export]').addEventListener('click', async () => {
    if (!frames.length) { status.textContent = 'Add frames first.'; return; }
    if (exporting) return;
    // A delay that was just typed counts too, also when the button does not take the focus.
    if (document.activeElement?.matches('[data-delay]')) document.activeElement.blur();
    exporting = true;
    const list = frames.map(frame => ({ ...frame })), repeat = repeats(), before = result.changes;
    const pixelsOf = ({ canvas }) => contextOf(canvas).getImageData(0, 0, canvas.width, canvas.height).data;
    status.textContent = 'Encoding GIF…';
    try {
      const module = await import('gifenc');
      const { GIFEncoder, quantize, applyPalette } = module.default || module;
      const encoder = GIFEncoder();
      let transparent = false;
      if (!await eachFrame(list, frame => { transparent ||= hasClearPixels(pixelsOf(frame)); })) return;
      // The frame before must not show through the transparent parts, so each frame is cleared after its time.
      const clearing = transparent ? { transparent, transparentIndex: 0, dispose: 2 } : {};
      const complete = await eachFrame(list, (frame, i) => {
        const { width, height } = frame.canvas;
        const { index, palette } = gifColors(pixelsOf(frame), { quantize, applyPalette }, transparent);
        encoder.writeFrame(index, width, height, { palette, delay: frame.delay, repeat, ...clearing });
        status.textContent = `Encoding GIF… ${i + 1} of ${list.length}`;
      });
      if (!complete) return;
      encoder.finish();
      const blob = new Blob([encoder.bytes()], { type: 'image/gif' });
      if (before !== result.changes) { status.textContent = 'The animation was changed while the file was being made. Export it again.'; return; }
      result.show(blob, 'edited-animation.gif');
      status.textContent = `Exported ${countOf(list.length)}.`;
    } catch (error) { status.textContent = 'GIF export failed. ' + reasonOf(error); } finally { exporting = false; }
  });
  host.querySelector('[data-upload-gif]')?.addEventListener('click', () => host.querySelector('[data-gif-file]')?.click());
  host.querySelector('[data-upload-frames]')?.addEventListener('click', () => host.querySelector('[data-add-frames]')?.click());
  host.querySelector('[data-fps]')?.addEventListener('change', e => {
    const inp = host.querySelector('[data-all-delay]');
    if (inp) inp.value = Math.round(1000 / Number(e.target.value));
  });
  bindMenus(host.querySelector('[data-menubar]'), act => {
    if (act === 'open-gif') host.querySelector('[data-gif-file]')?.click();
    else if (act === 'add-frames') host.querySelector('[data-add-frames]')?.click();
    else if (act === 'export') host.querySelector('[data-export]')?.click();
    else if (act === 'reverse') host.querySelector('[data-reverse]')?.click();
    else if (act === 'pingpong') host.querySelector('[data-pingpong]')?.click();
    else if (act === 'playpause') host.querySelector('[data-playpause]')?.click();
  });
  autosave.restore();
  return () => { narrow.removeEventListener('change', arrange); autosave.close(); gifs++; stopPlay(); controller.abort(); links.clear(); };
}
