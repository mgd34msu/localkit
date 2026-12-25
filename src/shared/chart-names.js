// The words in a chart, cut only where they have no room. Needs the 2D context of a canvas and no page.

const oneLine = name => String(name).replace(/\s+/g, ' ').trim();
/** The text, or its start with "…" when it is wider than `room`. */
export function fittingText(ctx, text, room) {
  text = oneLine(text);
  if (ctx.measureText(text).width <= room) return text;
  let low = 0, high = Math.min(text.length, 300);
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (ctx.measureText(text.slice(0, middle).trimEnd() + '…').width <= room) low = middle; else high = middle - 1;
  }
  return low ? text.slice(0, low).replace(/[\ud800-\udbff]$/, '').trimEnd() + '…' : '';
}

// Whether a name with a number can be cut to `start`.
function staysClear(name, start, all) {
  const isSplit = /\p{Nd}[.,:/-]?$/u.test(start) && /^[.,:/-]?\p{Nd}/u.test(name.slice(start.length));
  return /\p{L}{2}/u.test(name) && !isSplit && all().every(other => other === name || !other.startsWith(start));
}
const GAP = 8, WIDEST = 168, WORD = 56;
/**
 * Writes the names under the bars or points of a chart. The first stands in the middle of `step` behind `left`, the others
 * follow in steps of `step`. Of more than nine, or where not all have room, only every second, third ...
 * is written, whole or with at least six letters, as long as no two different ones look the same. Numbers and dates such as
 * 2026-01-05 stay whole. Names with words and a number, such as "Laptop 15 inch", are cut behind the number, if no other
 * name begins like that, also none that is not written.
 */
export function writeNames(ctx, names, { left, step, y }) {
  const { width } = ctx.canvas;
  let lines;
  const all = () => lines ??= names.map(oneLine);
  const placeOf = i => left + (i + .5) * step, roomOf = (i, every) => Math.min(every * step - GAP, 2 * placeOf(i) - GAP, 2 * (width - placeOf(i)) - GAP);
  const shownWith = every => {
    const shown = [];
    for (let i = 0; i < names.length; i += every) shown.push({ i, name: String(names[i]), text: fittingText(ctx, names[i], roomOf(i, every)) });
    return shown;
  };
  const isClear = (shown, every) => {
    const seen = new Map();
    return shown.every(({ i, name, text }) => {
      if (seen.has(text) && seen.get(text) !== name) return false;
      seen.set(text, name);
      if (!text.endsWith('…') || name.trim().endsWith('…')) return Boolean(text) || !name.trim();
      return roomOf(i, every) >= WORD && (!/\p{Nd}/u.test(name) || staysClear(oneLine(name), text.slice(0, -1), all));
    });
  };
  let every = 0, shown = [];
  for (let room = 16; room <= WIDEST; room += Math.max(4, step)) {
    const next = Math.max(1, Math.ceil(names.length / 9), Math.ceil((room + GAP) / step));
    if (next === every) continue;
    shown = shownWith(every = next);
    if (isClear(shown, every)) break;
  }
  ctx.textAlign = 'center';
  for (const { i, text } of shown) ctx.fillText(text, placeOf(i), y);
}
