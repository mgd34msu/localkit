import { canvasOf, imageBlob } from './tools/images.js';

const formatClock = milliseconds => {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(part => String(part).padStart(2, '0')).join(':');
};

export function mountWidget(host, widget) {
  if (widget === 'keyboard') {
    host.innerHTML = '<div class="widget-panel"><p>Press any key while this page is focused.</p><div class="clock-face">…</div><pre class="text-output"></pre></div>';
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
  if (['webcam-recorder', 'voice-recorder', 'screen-recorder', 'webcam-photo'].includes(widget)) return mountRecorder(host, widget);
  if (widget === 'world-clock') {
    const zones = Intl.supportedValuesOf('timeZone');
    host.innerHTML = '<div class="widget-panel"><label>Time zone <select aria-label="Time zone"><option value="UTC">UTC</option></select></label><div class="clock-face"></div><p></p></div>';
    const select = host.querySelector('select');
    for (const zone of zones) select.add(new Option(zone.replaceAll('_', ' '), zone));
    select.value = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!select.value) select.value = 'UTC';
    const update = () => {
      const now = new Date();
      host.querySelector('.clock-face').textContent = now.toLocaleTimeString('en-GB', { timeZone: select.value });
      host.querySelector('p').textContent = now.toLocaleDateString(undefined, { timeZone: select.value, dateStyle: 'full' });
    };
    const interval = setInterval(update, 250);
    select.addEventListener('change', update);
    update();
    return () => clearInterval(interval);
  }
  let timer = null, start = 0, elapsed = 0, notified = false;
  const countdown = widget !== 'stopwatch';
  const pomodoro = widget === 'pomodoro-timer';
  const ticks = widget === 'metronome';
  host.innerHTML = `<div class="widget-panel">
    ${countdown ? `<label>${ticks ? 'Beats per minute' : 'Minutes'} <input type="number" min="${ticks ? 20 : .01}" max="${ticks ? 300 : 10080}" step="any" value="${ticks ? 100 : pomodoro ? 25 : 5}"></label>` : ''}
    <div class="clock-face"></div>
    <div class="widget-controls"><button class="button primary-button" data-start>Start</button><button class="button secondary-button" data-pause>Pause</button><button class="button secondary-button" data-reset>Reset</button>${widget === 'stopwatch' ? '<button class="button secondary-button" data-lap>Lap</button>' : ''}${pomodoro ? '<button class="button secondary-button" data-break>5-minute break</button>' : ''}</div>
    <p role="status"></p><ol></ol>
  </div>`;
  const input = host.querySelector('input');
  const face = host.querySelector('.clock-face');
  const status = host.querySelector('[role=status]');
  let audio;
  function beep(frequency = 600) {
    if (!audio) return;
    const oscillator = audio.createOscillator();
    const volume = audio.createGain();
    oscillator.frequency.value = frequency;
    volume.gain.value = .06;
    oscillator.connect(volume).connect(audio.destination);
    oscillator.start();
    volume.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .11);
    oscillator.stop(audio.currentTime + .12);
  }
  function stop() { clearInterval(timer); timer = null; }
  function update() {
    const delta = elapsed + (timer ? performance.now() - start : 0);
    const remaining = countdown ? Number(input.value) * 60000 - delta : delta;
    face.textContent = ticks ? input.value + ' BPM' : formatClock(remaining);
    if (countdown && !ticks && remaining <= 0 && timer && !notified) {
      notified = true; elapsed += performance.now() - start; stop(); beep(880); status.textContent = 'Time’s up.';
    }
  }
  input?.addEventListener('input', () => { stop(); elapsed = 0; notified = false; update(); });
  host.querySelector('[data-start]').addEventListener('click', () => {
    if (timer) return;
    if (input && !input.checkValidity()) { input.reportValidity(); return; }
    if (notified) elapsed = 0;
    status.textContent = '';
    notified = false;
    audio ||= new AudioContext();
    audio.resume();
    start = performance.now();
    timer = setInterval(ticks ? beep : update, ticks ? 60000 / Number(input.value) : 100);
    if (ticks) beep();
    update();
  });
  host.querySelector('[data-pause]').addEventListener('click', () => {
    if (timer) elapsed += performance.now() - start;
    stop(); update();
  });
  host.querySelector('[data-reset]').addEventListener('click', () => {
    stop(); elapsed = 0; notified = false; status.textContent = ''; host.querySelector('ol').replaceChildren(); update();
  });
  host.querySelector('[data-lap]')?.addEventListener('click', () => {
    const lap = document.createElement('li');
    lap.textContent = face.textContent;
    host.querySelector('ol').append(lap);
  });
  host.querySelector('[data-break]')?.addEventListener('click', () => {
    input.value = '5';
    stop(); elapsed = 0; notified = false; status.textContent = 'Break ready.'; update();
  });
  update();
  return () => { stop(); audio?.close(); };
}

function mountRecorder(host, widget) {
  const screen = widget === 'screen-recorder';
  const camera = widget.startsWith('webcam');
  const snapshot = widget === 'webcam-photo';
  host.innerHTML = `<div class="widget-panel">
    <div class="widget-controls"><button data-start class="button primary-button">Start</button><button data-stop class="button secondary-button" disabled>${snapshot ? 'Take photo' : 'Stop'}</button></div>
    <p role="status"></p><video autoplay muted playsinline hidden></video><div data-output></div>
  </div>`;
  const start = host.querySelector('[data-start]');
  const end = host.querySelector('[data-stop]');
  const status = host.querySelector('[role=status]');
  const preview = host.querySelector('video');
  const output = host.querySelector('[data-output]');
  let stream, recorder, objectURL, disposed = false;
  function stop() {
    if (recorder?.state === 'recording') recorder.stop();
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    preview.srcObject = null;
    preview.hidden = true;
    start.disabled = false;
    end.disabled = true;
  }
  function show(blob, filename) {
    if (disposed) return;
    if (objectURL) URL.revokeObjectURL(objectURL);
    objectURL = URL.createObjectURL(blob);
    const media = document.createElement(snapshot ? 'img' : camera || screen ? 'video' : 'audio');
    media.src = objectURL;
    if (!snapshot) media.controls = true;
    const link = document.createElement('a');
    link.href = objectURL; link.download = filename; link.textContent = 'Download ' + filename; link.className = 'button secondary-button';
    output.replaceChildren(media, link);
    status.textContent = 'Ready to download.';
  }
  start.addEventListener('click', async () => {
    if (!isSecureContext || !navigator.mediaDevices) { status.textContent = 'Recording requires localhost or HTTPS with a trusted certificate.'; return; }
    start.disabled = true;
    try {
      const result = screen ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }) :
        await navigator.mediaDevices.getUserMedia({ video: camera, audio: !snapshot });
      if (disposed) { result.getTracks().forEach(track => track.stop()); return; }
      stream = result;
      if (camera || screen) { preview.hidden = false; preview.srcObject = stream; }
      for (const track of stream.getTracks()) track.addEventListener('ended', stop, { once: true });
      if (!snapshot) {
        const chunks = [];
        recorder = new MediaRecorder(stream);
        const type = recorder.mimeType;
        recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
        recorder.onstop = () => show(new Blob(chunks, { type }), 'recording.' + (type.includes('mp4') ? 'mp4' : type.includes('ogg') ? 'ogg' : 'webm'));
        recorder.start(200);
      }
      end.disabled = false;
      status.textContent = snapshot ? 'Camera ready.' : 'Recording…';
    } catch (error) { stop(); status.textContent = error.message; }
  });
  end.addEventListener('click', async () => {
    if (!snapshot) { stop(); return; }
    if (!preview.videoWidth) { status.textContent = 'Wait for the camera preview.'; return; }
    const canvas = canvasOf(preview.videoWidth, preview.videoHeight);
    canvas.getContext('2d').drawImage(preview, 0, 0);
    stop();
    show(await imageBlob(canvas), 'photo.png');
  });
  return () => { disposed = true; stop(); if (objectURL) URL.revokeObjectURL(objectURL); };
}
