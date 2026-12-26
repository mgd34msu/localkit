// People press buttons twice, as in other programs. When the first press moves the page, for example to a result or to a
// new mark, something else lies under the finger by then, and the second press would set that off.
const controlAt = node => node.closest?.('button, a, input, select, textarea, label, summary, [role=button], [role=option], [role=menuitem], [role=tab]');

export function dropStrayPresses(target) {
  let last = null;
  target.addEventListener('click', event => {
    const { clientX: x, clientY: y, detail: count } = event, control = controlAt(event.target);
    if (!count) return; // from the keyboard, or from a script
    // The browser counts the presses that follow each other at once in one place, as the settings of the computer say.
    if (count > 1 && last && control && control !== last && hasLeft(last, x, y)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    last = control;
  }, true);
}
// Not if it was replaced or hidden, as when Pause takes the place of Play: that one may be pressed at once.
function hasLeft(control, x, y) {
  if (!control.isConnected || !control.checkVisibility()) return false;
  const { left, top, right, bottom } = control.getBoundingClientRect();
  return x < left || x > right || y < top || y > bottom;
}
