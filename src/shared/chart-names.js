// The words in a chart, cut only where they have no room. Needs the 2D context of a canvas and no page.

const oneLine = name => String(name).replace(/\s+/g, ' ').trim();
// 1 250 000, 1'250'000 and 1,250,000.50, but not the address 192.168.100.200
const GROUPED = /(?<![\p{Nd}.,])(?!(?:\p{Nd}+\.){3}\p{Nd}+(?!\p{Nd}))\p{Nd}{1,3}([ '’.,])\p{Nd}{3}(?:\1\p{Nd}{3})*(?:[.,]\p{Nd}+)?(?!\1?\p{Nd})/gu;
/**
 * The text, or its start with "…" when it is wider than `room`. A number in groups is left out as a whole when there are
 * words in front of it, because its first groups alone would be another number.
 */
export function fittingText(ctx, text, room) {
  text = oneLine(text);
  if (ctx.measureText(text).width <= room) return text;
  let low = 0, high = Math.min(text.length, 300);
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (ctx.measureText(text.slice(0, middle).trimEnd() + '…').width <= room) low = middle; else high = middle - 1;
  }
  const start = text.slice(0, low).replace(/[\ud800-\udbff]$/, '').trimEnd();
  for (const { 0: number, index } of text.slice(0, low + 40).matchAll(GROUPED)) {
    if (index < start.length && start.length < index + number.length && /\p{L}/u.test(text.slice(0, index))) return text.slice(0, index).trimEnd() + '…';
  }
  return low ? start + '…' : '';
}

// Whether a name with a number can be cut to `start`. One sign between two digits belongs to the number: 1.5, 10:30,
// 2026-01-05, 1 250 000, 1'250'000, 1_200.
const SIGN = String.raw`[ .,:/_'’٫٬\p{Pd}]`, ENDS = new RegExp(`\\p{Nd}${SIGN}?$`, 'u'), GOES_ON = new RegExp(`^${SIGN}?\\p{Nd}`, 'u');
function staysClear(name, start, all) {
  const isSplit = ENDS.test(start) && GOES_ON.test(name.slice(start.length));
  return /\p{L}{2}/u.test(name) && !isSplit && all().every(other => other === name || !other.startsWith(start));
}
const GAP = 8;
/**
 * Writes the names under the bars or points of a chart. The first stands in the middle of `step` behind `left`, the others
 * follow in steps of `step`, in letters of `size` pixels. Of more than `most`, or where not all have room, only every second,
 * third ... is written, whole or with at least six letters, as long as no two different ones look the same. Numbers and dates
 * such as 1 250 000 and 2026-01-05 stay whole. Names with words and a number, such as "Laptop 15 inch", are cut behind the
 * number, if no other name begins like that, also none that is not written.
 */
export function writeNames(ctx, names, { left, step, y, size = 14, most = 9 }) {
  const WIDEST = 12 * size, WORD = 4 * size; // about 20 and six letters
  const { width } = ctx.canvas;
  let lines;
  const all = () => lines ??= names.map(oneLine);
  const placeOf = i => left + (i + .5) * step, roomOf = (i, every) => Math.min(every * step - GAP, 2 * placeOf(i) - GAP, 2 * (width - placeOf(i)) - GAP);
  const isFine = ({ i, name, text }, every) => {
    if (!text.endsWith('…') || name.trim().endsWith('…')) return Boolean(text) || !name.trim();
    return roomOf(i, every) >= WORD && (!/\p{Nd}/u.test(name) || staysClear(oneLine(name), text.slice(0, -1), all));
  };
  // A name at the edge of the picture has less room than the others. It is left out when it is not clear there.
  const shownWith = every => {
    const shown = [];
    for (let i = 0; i < names.length; i += every) shown.push({ i, name: String(names[i]), text: fittingText(ctx, names[i], roomOf(i, every)) });
    const kept = shown.filter(one => roomOf(one.i, every) === every * step - GAP || isFine(one, every));
    return kept.length > 1 ? kept : shown;
  };
  const isClear = (shown, every) => {
    const seen = new Map();
    return shown.every(one => {
      if (seen.has(one.text) && seen.get(one.text) !== one.name) return false;
      seen.set(one.text, one.name);
      return isFine(one, every);
    });
  };
  let every = 0, shown = [];
  // Names that are not clear in that room get up to half of the picture, if that makes them clear.
  for (let room = 16; room <= Math.max(WIDEST, width / 2); room += Math.max(4, step)) {
    const next = Math.max(1, Math.ceil(names.length / most), Math.ceil((room + GAP) / step));
    if (next === every) continue;
    const now = shownWith(every = next), clear = isClear(now, every);
    if (clear || room <= WIDEST) shown = now;
    if (clear) break;
  }
  ctx.textAlign = 'center';
  for (const { i, text } of shown) ctx.fillText(text, placeOf(i), y);
}
