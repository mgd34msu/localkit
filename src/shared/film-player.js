import { openAgain } from './film-again.js';

// WebM films in Safari 27.2. As soon as a <video> with such a film has a place on the page, Safari stops the whole tab for
// good: its player takes a lock (platformVideoLayer) and then waits for the same lock (videoLayerSize). Without a place on the
// page the player works. So LocalKit draws its pictures on a canvas there, with buttons of its own where the video had them.
// Version 26 could not be tried and is treated the same.

const version = navigator.vendor.startsWith('Apple') && /^(?:Mac|iP)/.test(navigator.platform) ? Number(/Version\/(\d+)/.exec(navigator.userAgent)?.[1] ?? 27) : 0;
const LARGEST = 1920; // pixels of the longer side of a drawn picture
const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** Whether a <video> with this file must not have a place on the page. */
export const needsCanvas = file => version >= 26 && (/webm|matroska/i.test(file.type) || /\.(?:webm|mkv)$/i.test(file.name ?? ''));

const drawn = new WeakMap(); // video → what ends its canvas
/** Call it before the video on the page gets the address of `file`. */
export function prepareFilm(video, file) {
  openAgain(video);
  drawn.get(video)?.();
  drawn.delete(video);
  video.toggleAttribute('data-drawn', needsCanvas(file));
  if (video.hasAttribute('data-drawn')) drawn.set(video, drawFilm(video));
}

function drawFilm(video) {
  const end = new AbortController(), { signal } = end, on = (names, act) => { for (const name of names) video.addEventListener(name, act, { signal }); };
  const canvas = document.createElement('canvas');
  canvas.className = 'film-picture';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', video.getAttribute('aria-label') ?? 'Picture of the film');
  const copyStyle = () => { canvas.style.cssText = video.style.cssText; }, watch = new MutationObserver(copyStyle);
  copyStyle();
  watch.observe(video, { attributeFilter: ['style'] });
  const draw = () => {
    if (signal.aborted || video.readyState < 2 || !video.videoWidth) return;
    const share = Math.min(1, LARGEST / Math.max(video.videoWidth, video.videoHeight)), width = Math.round(video.videoWidth * share), height = Math.round(video.videoHeight * share);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    canvas.getContext('2d', { willReadFrequently: false }).drawImage(video, 0, 0, width, height);
  };
  const follow = () => { if (signal.aborted) return; draw(); video.requestVideoFrameCallback?.(follow); };
  on(['loadeddata', 'seeked', 'pause', 'ended'], draw);
  canvas.addEventListener('contextrestored', draw, { signal });
  video.requestVideoFrameCallback?.(follow);
  video.preload = 'auto';
  const parts = [canvas];
  if (video.controls) {
    const bar = document.createElement('div');
    bar.className = 'film-bar widget-controls';
    bar.innerHTML = '<button type="button" class="button secondary-button" data-film-play>Play</button><input type="range" min="0" max="0" step="0.01" value="0" aria-label="Place in the film"><span></span><button type="button" class="button secondary-button" data-film-sound aria-pressed="false">Mute</button>';
    const [play, place, time, sound] = bar.children;
    const show = () => {
      const { duration, currentTime } = video, length = Number.isFinite(duration) ? duration : currentTime;
      place.max = length;
      place.value = currentTime;
      time.textContent = `${clock(currentTime)} / ${clock(length)}`;
      place.setAttribute('aria-valuetext', time.textContent);
      play.textContent = video.paused || video.ended ? 'Play' : 'Pause';
      sound.setAttribute('aria-pressed', String(video.muted));
    };
    play.addEventListener('click', () => { if (video.paused || video.ended) video.play().catch(() => {}); else video.pause(); });
    place.addEventListener('input', () => { video.currentTime = place.value; });
    sound.addEventListener('click', () => { video.muted = !video.muted; });
    on(['loadedmetadata', 'durationchange', 'timeupdate', 'seeked', 'play', 'pause', 'ended', 'volumechange'], show);
    on(['error'], () => { canvas.hidden = true; bar.textContent = 'This browser cannot play this film. Download it to watch it.'; });
    show();
    parts.push(bar);
  }
  video.after(...parts);
  return () => { end.abort(); watch.disconnect(); for (const part of parts) part.remove(); };
}
