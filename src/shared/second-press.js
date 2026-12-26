// People press buttons twice, as in other programs. When the first press moves the page, for example to a result or to a
// new mark, something else lies under the finger by then, and the second press would set that off.
// Between the two presses of one double press: milliseconds, and pixels for a mouse and for a finger
const AT_MOST = 500, NEAR = 5, NEAR_FINGER = 20;
const controlAt = node => node.closest?.('button, a, input, select, textarea, label, summary, [role=button], [role=option], [role=menuitem], [role=tab]');

export function dropStrayPresses(target) {
  let last = null, near = NEAR;
  target.addEventListener('pointerdown', ({ pointerType }) => { near = pointerType === 'mouse' ? NEAR : NEAR_FINGER; }, true);
  target.addEventListener('click', event => {
    if (!event.detail) return; // from the keyboard, or from a script
    const { clientX: x, clientY: y, timeStamp: time } = event, control = controlAt(event.target);
    const isSecond = last && time - last.time < AT_MOST && Math.hypot(x - last.x, y - last.y) < near;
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
