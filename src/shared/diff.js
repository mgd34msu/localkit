// Line by line comparison of typed or extracted text. A missing line break after the last line is not a change:
// without this, the last line of the shorter text shows as removed and added again.
// In text from Windows, the other side ends the same line with "\r\n".
const cut = line => line.replace(/\r?\n$/, '');
const sameLine = (one, two) => one === two || one.endsWith('\n') !== two.endsWith('\n') && cut(one) === cut(two);
// `options` go to diffLines(). With a `timeout` in milliseconds the result is undefined when the time was not enough.
export async function diffTextLines(before, after, options = {}) {
  const { diffLines } = await import('diff');
  const parts = diffLines(before, after, { ...options, comparator: sameLine });
  // The last line of one text can have parts of the other behind it.
  for (const part of parts?.slice(0, -1) ?? []) {
    if (part.value.endsWith('\n')) continue;
    const last = '\n' + part.value.slice(part.value.lastIndexOf('\n') + 1);
    part.value += `\n${before}\n${after}`.includes(last + '\r\n') ? '\r\n' : '\n';
  }
  return parts;
}

const linesOf = text => text.match(/[^\n]*\n|[^\n]+$/g) || [];
// The places, as pairs of numbers, of lines that stand in both lists in the same order: a longest row of the lines that
// each list has once, and their equal neighbours. Takes about as long as sorting the lines.
function anchors(left, right) {
  const counts = new Map();
  const count = (list, side) => list.forEach((id, at) => { const entry = counts.get(id) || counts.set(id, { times: [0, 0], at: [0, 0] }).get(id); entry.times[side]++; entry.at[side] = at; });
  count(left, 0); count(right, 1);
  const once = [...counts.values()].filter(({ times }) => times[0] === 1 && times[1] === 1).map(({ at }) => at).sort((a, b) => a[0] - b[0]);
  // The longest row in which the places in the second list grow as well.
  const ends = [], before = [];
  once.forEach(([, place], i) => {
    let low = 0, high = ends.length;
    while (low < high) { const middle = (low + high) >> 1; if (once[ends[middle]][1] < place) low = middle + 1; else high = middle; }
    before[i] = ends[low - 1]; ends[low] = i;
  });
  const row = [];
  for (let i = ends.at(-1); i !== undefined; i = before[i]) row.push(once[i]);
  const pairs = [];
  let x = 0, y = 0;
  for (const [a, b] of [...row.reverse(), [left.length, right.length]]) {
    while (x < a && y < b && left[x] === right[y]) pairs.push([x++, y++]);
    const back = [];
    for (let i = a - 1, j = b - 1; i >= x && j >= y && left[i] === right[j]; i--, j--) back.push([i, j]);
    pairs.push(...back.reverse());
    if (a < left.length) pairs.push([a, b]);
    x = a + 1; y = b + 1;
  }
  return pairs;
}
// The same for long texts with little in common. Lines that only one text has are set aside first, because they cannot
// match anything. If the rest still takes longer than `timeout` milliseconds, lines that moved can count as removed and
// added although a shorter list of changes exists; `rough` is true then.
export async function diffManyLines(before, after, { timeout = 3000 } = {}) {
  const { diffArrays } = await import('diff');
  const texts = [linesOf(before), linesOf(after)], ids = new Map(), windows = texts.flat().some(line => line.endsWith('\r\n'));
  // A last line without a line break is the same line as one with it.
  const [left, right] = texts.map((lines, side) => {
    const last = lines.at(-1);
    if (last === undefined || last.endsWith('\n')) return lines;
    const other = texts[1 - side];
    return [...lines.slice(0, -1), last + (other.includes(last + '\r\n') || windows && !other.includes(last + '\n') ? '\r\n' : '\n')];
  }).map(lines => lines.map(line => { if (!ids.has(line)) ids.set(line, ids.size); return ids.get(line); }));
  const inLeft = new Set(left), inRight = new Set(right);
  const common = [left.flatMap((id, i) => inRight.has(id) ? [i] : []), right.flatMap((id, i) => inLeft.has(id) ? [i] : [])];
  const lists = [common[0].map(i => left[i]), common[1].map(i => right[i])];
  const found = diffArrays(...lists, { timeout }), pairs = [];
  if (found) {
    let x = 0, y = 0;
    for (const { count, added, removed } of found) {
      if (!added && !removed) for (let i = 0; i < count; i++) pairs.push([x + i, y + i]);
      if (!added) x += count;
      if (!removed) y += count;
    }
  } else pairs.push(...anchors(...lists));
  const names = [...ids.keys()], parts = [];
  const add = (list, from, to, kind) => { if (to > from) parts.push({ value: list.slice(from, to).map(id => names[id]).join(''), added: kind === 'added', removed: kind === 'removed', count: to - from }); };
  let x = 0, y = 0;
  // Pairs that follow each other are one part.
  for (let i = 0; i <= pairs.length; i++) {
    const [a, b] = pairs[i] ? [common[0][pairs[i][0]], common[1][pairs[i][1]]] : [left.length, right.length];
    add(left, x, a, 'removed'); add(right, y, b, 'added');
    if (!pairs[i]) break;
    let length = 1;
    while (pairs[i + 1] && common[0][pairs[i + 1][0]] === a + length && common[1][pairs[i + 1][1]] === b + length) { length++; i++; }
    add(right, b, b + length); x = a + length; y = b + length;
  }
  const last = parts.at(-1);
  // The break that was added above belongs to no text if nothing follows it.
  if (last && !(last.removed ? before : after).endsWith('\n')) last.value = cut(last.value);
  return { parts, rough: !found };
}

const ORDER = ['Characters', 'Words', 'Lines'];
/**
 * Compares two texts by 'Lines', 'Words' or 'Characters', or by 'Loose words', for which spaces are no difference.
 * Every step may take `seconds`. If words or characters take longer, the next larger unit is used: `mode` names it.
 * Returns { parts, mode, rough }. For long texts use compareTexts() of compare.js, which leaves the page free.
 */
export async function compareNow(before, after, { mode = 'Lines', seconds = 6 } = {}) {
  const { diffChars, diffWords, diffWordsWithSpace } = await import('diff'), limit = { timeout: seconds * 1000 };
  for (const unit of mode === 'Loose words' ? [mode] : ORDER.slice(ORDER.indexOf(mode), -1)) {
    const parts = (unit === 'Characters' ? diffChars : unit === 'Words' ? diffWordsWithSpace : diffWords)(before, after, limit);
    if (parts) return { parts, mode: unit, rough: false };
  }
  // diffManyLines() finds as few changes, but can choose others among equal lines.
  const parts = await diffTextLines(before, after, { timeout: Math.min(1500, limit.timeout) });
  return parts ? { parts, mode: 'Lines', rough: false } : { mode: 'Lines', ...await diffManyLines(before, after, limit) };
}
