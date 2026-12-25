// A number field tells its new value with `change`: after a press of an arrow key or of its small arrows, with Enter, and when
// the focus leaves it. Firefox sends none when the value is that of its last `change`, also when the page has written another
// one since then, as Undo does. The Studio would then miss that press.

// Sends the missing event for the number fields in `host`.
export function reportEveryNumber(host) {
  let open = null; // the field with a value that was not told yet
  let pressing = false, stepped = false; // whether an arrow is held down, and whether it gave that value
  const tell = () => { open?.dispatchEvent(new Event('change', { bubbles: true })); };
  const on = (name, listener) => host.addEventListener(name, listener, true);
  on('input', ({ target }) => { if (target.type === 'number') { open = target; stepped = pressing; } });
  on('change', ({ target }) => { if (target === open) open = null; });
  on('keydown', ({ key }) => { pressing = key === 'ArrowUp' || key === 'ArrowDown'; });
  on('pointerdown', () => { pressing = true; });
  on('keyup', ({ key }) => { pressing = false; if (stepped || key === 'Enter') tell(); });
  // The browser's own event comes right after this.
  on('pointerup', () => { pressing = false; if (stepped) setTimeout(tell); });
  on('focusout', ({ target }) => { if (target === open) tell(); });
}
