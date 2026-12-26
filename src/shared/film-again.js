// WebKit on Linux refuses a good film now and then while the computer is busy: in 4 of 72 tries on a page without LocalKit it
// reported error 4 or never answered. The same film opens at one of the next tries, and in rare cases only after 25 seconds. For the
// subtitles of some MKV files it waits without end.

const isShaky = 'GestureEvent' in globalThis && /Linux/.test(navigator.platform);
const PATIENCE = 10000; // milliseconds without an answer, once the browser has said that it gets nothing
const steady = new WeakSet();

/**
 * Has a video element report an error when it never answers, and there try again before it reports one. Call it before the
 * element gets an address and a listener for errors.
 */
export function openAgain(video) {
  if (steady.has(video)) return;
  steady.add(video);
  let address, errors, waits, timer;
  const fresh = () => { if (video.currentSrc !== address) { address = video.currentSrc; errors = waits = 0; } };
  const again = () => {
    const isPlaying = !video.paused;
    video.load();
    if (isPlaying) video.play().catch(() => {});
  };
  const wait = () => {
    clearTimeout(timer);
    const waiting = address, had = video.hasAttribute('src');
    timer = setTimeout(() => {
      // It has answered, or it got another film or none meanwhile.
      if (video.readyState || video.error || video.currentSrc !== waiting || video.hasAttribute('src') !== had) return;
      if (isShaky && waits++ < 2) { again(); wait(); } else video.dispatchEvent(new Event('error'));
    }, PATIENCE);
  };
  video.addEventListener('stalled', () => { fresh(); wait(); });
  video.addEventListener('error', event => {
    clearTimeout(timer);
    fresh();
    if (!isShaky || !event.isTrusted || video.readyState || !address.startsWith('blob:') || errors === 5) return;
    errors++;
    event.stopImmediatePropagation();
    again();
  });
}
