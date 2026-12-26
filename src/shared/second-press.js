// People press buttons twice, as in other programs. When the first press moves the page, for example to a result or to a
// new mark, something else lies under the finger by then, and the second press would set that off.
const controlAt = node => node.closest?.('button, a, input, select, textarea, label, summary, [role=button], [role=option], [role=menuitem], [role=tab]');

// The browser counts the presses that follow each other at once in one place, as the settings of the computer say. Safari and
// Firefox do not count those of a finger, so these are measured as on Android: milliseconds and pixels.
const DOUBLE_TAP = 300, NEAR = 20;

export function dropStrayPresses(target) {
  let last = null, byFinger = false;
  target.addEventListener('pointerdown', ({ pointerType }) => { byFinger = pointerType === 'touch'; }, true);
  target.addEventListener('click', event => {
    const { clientX: x, clientY: y, timeStamp: time, detail: count } = event, control = controlAt(event.target);
    if (!count) return; // from the keyboard, or from a script
    const isSecond = last && (count > 1 || byFinger && time - last.time < DOUBLE_TAP && Math.hypot(x - last.x, y - last.y) < NEAR);
    if (isSecond && control && control !== last.control && hasLeft(last.control, x, y)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    last = control && { control, x, y, time };
  }, true);
}
// Not if it was replaced or hidden, as when Pause takes the place of Play: that one may be pressed at once.
function hasLeft(control, x, y) {
  if (!control.isConnected || !control.checkVisibility()) return false;
  const { left, top, right, bottom } = control.getBoundingClientRect();
  return x < left || x > right || y < top || y > bottom;
}
