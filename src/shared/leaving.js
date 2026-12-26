// The question of the browser before a page with unsaved content is reloaded or closed.
import { isTouchSafari } from './touch-safari.js';

// An iPhone never asks: it sends no 'beforeunload' at all. So the page says there that it has to stay open, while something is
// unsaved for longer than a moment. src/main.js shows that when it gets this event.
export const NEVER_ASKS = isTouchSafari;
export const KEEP_OPEN = 'localkit-keep-open';
const reasons = new Set();
let watching = 0, seen = 0, isSaid = false;
function look() {
  const isUnsaved = [...reasons].some(unsaved => unsaved());
  seen = isUnsaved ? seen + 1 : 0;
  if (isSaid !== seen > 1) dispatchEvent(new CustomEvent(KEEP_OPEN, { detail: isSaid = seen > 1 }));
  if (!reasons.size) { clearInterval(watching); watching = 0; }
}
/** Shows the notice while `unsaved()` is true, in browsers that never ask. Returns a function that ends it. */
export function sayKeepOpen(unsaved) {
  if (!NEVER_ASKS) return () => {};
  reasons.add(unsaved);
  watching ||= setInterval(look, 1000);
  return () => { reasons.delete(unsaved); };
}

/**
 * Lets the browser ask before the page is reloaded or closed while `unsaved()` is true. Returns a function that ends it.
 * `unseen` is true for what the user cannot see already, such as a recording that is still running.
 */
export function askBeforeLeaving(unsaved, unseen = unsaved) {
  const ask = event => { if (unsaved()) { event.preventDefault(); event.returnValue = true; } }, end = sayKeepOpen(unseen);
  addEventListener('beforeunload', ask);
  return () => { removeEventListener('beforeunload', ask); end(); };
}
