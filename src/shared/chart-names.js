// The words in a chart. Two different names never look the same, no number is cut so that it reads as another one, and a
// name that is not written whole in a chart is listed under it. Needs the 2D context of a canvas and no page.
import { characters } from './words.js';

const oneLine = name => String(name).replace(/\s+/g, ' ').trim();
// What tells two names apart on a screen: signs without a picture take no room.
const looks = name => oneLine(String(name).replace(/\p{Default_Ignorable_Code_Point}/gu, '')).normalize();
// A number with what belongs to it: a sign or currency before it, groups such as 1 250 000, 2026-01-05, 10:30, 1_200 and
// 1.5e-7, and a unit that is written on to it, as in 50%, 5M or 10kg.
const NUMBER = /[-+−±]?\p{Sc}?[-+−±.]?\p{N}+(?:[ .,:/_'’٫٬\p{Pd}]\p{N}+)*(?:[eE][-+−]?\p{N}+)?(?:[%‰°]|\p{Sc}|\p{L}{1,3}(?![\p{L}\p{M}]))?/gu;

// Where each letter as it is read begins
const startsOf = text => { let end = 0; return characters(text).map(letter => (end += letter.length) - letter.length); };
const SEEN = 300; // no chart shows more signs of a name than this, from one end or the other
// Where a name may be cut: between two letters as they are read, and not inside a number. In ascending order.
function cutsOf(text) {
  const cuts = [];
  const add = (from, to) => {
    // Only the numbers near the signs in question are looked for, because a cell can hold millions of them.
    const before = Math.max(0, from - 64);
    const numbers = Array.from(text.slice(before, to + 64).matchAll(NUMBER), ({ 0: found, index }) => [before + index, before + index + found.length]);
    let next = 0;
    for (const index of startsOf(text.slice(from, to))) {
      const at = from + index;
      while (next < numbers.length && numbers[next][1] <= at) next++;
      if (at && !(next < numbers.length && numbers[next][0] < at)) cuts.push(at);
    }
  };
  add(0, Math.min(text.length, SEEN + 16));
  if (text.length > SEEN + 16) add(Math.max(SEEN + 16, text.length - SEEN), text.length);
  return cuts;
}
// The last of `cuts` at which `fits` holds, or 0. It holds up to some place and from there on not.
function lastThat(cuts, fits) {
  let low = 0, high = cuts.length;
  while (low < high) { const middle = (low + high + 1) >> 1; if (fits(cuts[middle - 1])) low = middle; else high = middle - 1; }
  return low ? cuts[low - 1] : 0;
}
const headOf = (text, at) => text.slice(0, at).trimEnd(), tailOf = (text, at) => text.slice(at).trimStart();
const fits = (ctx, text, room) => ctx.measureText(text).width <= room;
// The text, or its start with "…", or null when not even a start of it can be shown.
function endCut(ctx, text, room, cuts) {
  if (fits(ctx, text, room)) return text;
  const at = lastThat(cuts ?? cutsOf(text), at => at <= SEEN && fits(ctx, headOf(text, at) + '…', room));
  return at ? headOf(text, at) + '…' : null;
}
/** The text, or its start with "…" when it is wider than `room`. A number is never cut in two. */
export function fittingText(ctx, text, room) {
  text = oneLine(text);
  // A number without room at the start is left out as a whole, and the mark alone says that something is there.
  return endCut(ctx, text, room) ?? (fits(ctx, text[0] + '…', room) ? '…' : '');
}

// A cut name that keeps the part from `from` to `to`, where it differs from others, or null.
function keptApart(ctx, text, room, from, to, cuts) {
  const end = text.length, places = [0, ...cuts, end], ok = label => fits(ctx, label, room);
  // From the start of the word with the first difference to the end of the word with the last one.
  const edge = /[\s\p{P}_]/u, wordStart = most => places.findLast(at => at <= most && at >= most - 16 && (!at || edge.test(text[at - 1])));
  let start = places.findLast(at => at <= from) ?? 0, stop = places.find(at => at >= Math.max(to, from + 1)) ?? end;
  start = wordStart(start) ?? start;
  // A very short end says more with the word before it, as in "part 1".
  if (end - start < 4) start = wordStart(start - 2) ?? start;
  stop = places.find(at => at >= stop && at <= stop + 16 && (at === end || edge.test(text[at]))) ?? stop;
  // As much of the start of the name as fits before `rest`, which begins at `start`.
  const behind = rest => {
    if (!start) return ok(rest) ? rest : null;
    const at = lastThat(cuts.filter(at => at < start), at => ok(headOf(text, at) + '…' + rest));
    // One or two letters of the start would say nothing.
    return at >= 3 ? headOf(text, at) + '…' + rest : ok('…' + rest) ? '…' + rest : null;
  };
  const whole = behind(tailOf(text, start));
  if (whole) return whole;
  if (stop < end) { const part = behind(text.slice(start, stop).trim() + '…'); if (part) return part; }
  const lead = start ? '…' : '', at = lastThat(places.filter(at => at > start && at < end), at => ok(lead + text.slice(start, at).trim() + '…'));
  if (at > from) return lead + text.slice(start, at).trim() + '…';
  // A part of one long word, or a number at the start without room: the longest end that fits.
  const tail = cuts.find(at => ok('…' + tailOf(text, at)));
  return tail ? '…' + tailOf(text, tail) : null;
}
// How many signs all of these begin with, and how many they end with behind that.
function shared(texts) {
  let start = 0, end = 0;
  while (texts.every(text => start < text.length && text[start] === texts[0][start])) start++;
  while (texts.every(text => end < text.length - start && text.at(-1 - end) === texts[0].at(-1 - end))) end++;
  return [start, end];
}
/**
 * One line for each name, no wider than its room in `rooms`, so that different names give different lines. Names that would
 * be cut to the same words are cut at the start or in the middle, where they are alike. null where that cannot be done.
 */
export function shortNames(ctx, names, rooms) {
  const texts = names.map(oneLine), cuts = [], cutsAt = i => cuts[i] ??= cutsOf(texts[i]);
  const labels = texts.map((text, i) => endCut(ctx, text, rooms[i], fits(ctx, text, rooms[i]) ? [] : cutsAt(i)));
  for (let round = 0; ; round++) {
    const groups = new Map();
    labels.forEach((label, i) => {
      if (label === null) return;
      const seen = looks(label);
      if (!groups.has(seen)) groups.set(seen, []);
      groups.get(seen).push(i);
    });
    const alike = [...groups.values()].filter(group => group.some(i => String(names[i]) !== String(names[group[0]])));
    // Names of which no start can be shown get another cut, too.
    const none = round ? [] : labels.flatMap((label, i) => label === null ? [i] : []);
    if (none.length) alike.push(none);
    if (!alike.length) return labels;
    for (const group of alike) {
      if (round === 3) { for (const i of group) labels[i] = null; continue; }
      const [start, end] = shared([...new Set(group.map(i => texts[i]))]);
      for (const i of group) labels[i] = fits(ctx, texts[i], rooms[i]) ? texts[i] : keptApart(ctx, texts[i], rooms[i], start, texts[i].length - end, cutsAt(i));
    }
    if (round === 3) return labels;
  }
}

// The words of a text, each of which stays on one line. The groups of a number such as 1 250 000 or 030 12 34 are one word,
// but a date and a time are two.
const DATE_OR_TIME = /\p{N}[-:/]\p{N}/u;
const wordsOf = text => text.split(' ').reduce((words, word) => {
  const before = words.at(-1);
  if (before !== undefined && /\p{N}$/u.test(before) && /^\p{N}/u.test(word) && !DATE_OR_TIME.test(before.slice(before.lastIndexOf(' ') + 1)) && !DATE_OR_TIME.test(word)) words[words.length - 1] += ' ' + word;
  else words.push(word);
  return words;
}, []);
const BEHIND = /[\p{Pd}_/\\.,;:&|)\]}]/u, LISTED = 2000;
/**
 * The whole text in lines no wider than `room`, or null when it needs more than `most`. Lines end at spaces. With `split`, a
 * word that is wider than the room is broken, and a number only between two "…", so that no line reads as a number.
 */
export function wrapText(ctx, text, room, { most = Infinity, split = false } = {}) {
  const lines = [];
  let line = '';
  text = oneLine(text);
  if (text.length > LISTED) {
    if (!split) return null;
    text = headOf(text, LISTED) + '…';
  }
  for (let word of wordsOf(text)) {
    const joined = line ? `${line} ${word}` : word;
    if (fits(ctx, joined, room)) { line = joined; continue; }
    if (line) lines.push(line);
    while (!fits(ctx, word, room)) {
      if (!split || lines.length >= most) return null;
      // A line that goes on from the one before begins with "…", which must not stand alone.
      const least = word.startsWith('…') ? 1 : 0, cuts = cutsOf(word).filter(cut => cut > least);
      let at = lastThat(cuts, at => at <= SEEN && fits(ctx, word.slice(0, at), room));
      // Behind a hyphen or a slash where there is one in the second half.
      at = cuts.findLast(cut => cut <= at && cut > at / 2 && BEHIND.test(word[cut - 1])) ?? at;
      if (at) { lines.push(word.slice(0, at)); word = word.slice(at); continue; }
      const letters = startsOf(word.slice(0, SEEN));
      if (letters.length <= 2) break;
      at = lastThat(letters.slice(2), at => fits(ctx, word.slice(0, at) + '…', room)) || letters[2];
      // Between the groups of a number where there is such a place in the second half.
      const space = word.lastIndexOf(' ', at);
      if (space > at / 2) at = space;
      lines.push(word.slice(0, at).trimEnd() + '…');
      word = '…' + word.slice(at).trimStart();
    }
    line = word;
    if (lines.length >= most) return null;
  }
  lines.push(line);
  return lines.length > most ? null : lines;
}
/** A heading in at most `most` lines. `cut` says that it has no room for all of it. */
export function headingLines(ctx, text, room, most = 4) {
  const lines = wrapText(ctx, text, room, { split: true }), cut = lines.length > most;
  return { lines: cut ? [...lines.slice(0, most - 1), fittingText(ctx, lines.slice(most - 1).join(' '), room)] : lines, cut };
}
/** Whether the name at `i` looks like another one that is not the same, for example with one more space. */
export function lookAlikes(names) {
  const seen = new Map();
  for (const name of names) {
    const key = looks(name);
    if (!seen.has(key)) seen.set(key, new Set());
    seen.get(key).add(String(name));
  }
  return i => seen.get(looks(names[i])).size > 1;
}

const FROM_RIGHT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
/** Whether the first letter of a text belongs to a script that is written from the right. */
export const fromRight = text => FROM_RIGHT.test(String(text).match(/\p{L}/u)?.[0] ?? '');
/** fillText() in the direction of `name`, so that "…" stands where the name goes on. */
export function writeText(ctx, text, x, y, name = text) {
  if (!fromRight(name)) return ctx.fillText(text, x, y);
  ctx.direction = 'rtl';
  ctx.fillText(text, x, y);
  ctx.direction = 'ltr';
}

// Whether a name can be read into a cut label.
function couldBe(name, label) {
  const parts = label.split('…'), first = parts.shift(), last = parts.pop();
  if (last === undefined) return name === first;
  if (!name.startsWith(first)) return false;
  let at = first.length;
  for (const part of parts) {
    const found = name.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return name.length - last.length >= at && name.endsWith(last);
}
const GAP = 8;
/** Up to this many names, those that a chart has no room for are listed under it. */
export const LISTABLE = 100;
/**
 * Plans the names under the bars or points of a chart. The first stands in the middle of `step` behind `left`, the others
 * follow in steps of `step`, in letters of `size` pixels. Of more than `most`, or where not all have room, only every second,
 * third ... is written. A name is written whole or with at least six letters, in up to three lines, or cut where it is like
 * others, so that no two different ones look the same. Numbers and dates such as 1 250 000 and 2026-01-05 stay whole. Where
 * none of this can be done, the names get the numbers #1, #2 ... of their places.
 *
 * Returns { labels: [{ i, name, lines, isWhole }], height, key, draw() }: `height` is what the lines below the first one
 * need, `key` lists [number, name] of what is not written whole, and draw() writes the names with their first line at `y`.
 */
export function layoutNames(ctx, names, { left, step, y, size = 14, most = 9 }) {
  const WIDEST = 12 * size, WORD = 4 * size; // about 20 and six letters
  const { width } = ctx.canvas, lineHeight = Math.round(size * 1.25);
  let lines;
  const all = () => lines ??= names.map(oneLine);
  const placeOf = i => left + (i + .5) * step, roomOf = (i, every) => Math.min(every * step - GAP, 2 * placeOf(i) - GAP, 2 * (width - placeOf(i)) - GAP);
  const isFine = ({ i, name, text }, every) => {
    const full = oneLine(name);
    if (text === null) return false;
    if (text === full || text === '') return text === full;
    return roomOf(i, every) >= WORD && (!/\p{N}/u.test(full) || /\p{L}{2}/u.test(full) && all().every(other => other === full || !couldBe(other, text)));
  };
  // Three ways to write every so many names: cut at the end, whole in up to three lines, or cut where they are alike.
  const ways = [
    (at, every) => at.map(i => { const text = endCut(ctx, oneLine(names[i]), roomOf(i, every)); return { text, lines: [text] }; }),
    (at, every) => at.map(i => {
      const wrapped = roomOf(i, every) >= WORD ? wrapText(ctx, names[i], roomOf(i, every), { most: 3 }) : null;
      return { text: wrapped && oneLine(names[i]), lines: wrapped };
    }),
    (at, every) => shortNames(ctx, at.map(i => String(names[i])), at.map(i => roomOf(i, every))).map(text => ({ text, lines: [text] })),
  ];
  // A name at the edge of the picture has less room than the others. It is left out when it is not clear there.
  const shownWith = (way, every) => {
    const at = [];
    for (let i = 0; i < names.length; i += every) at.push(i);
    const shown = way(at, every).map((label, k) => ({ i: at[k], name: String(names[at[k]]), ...label }));
    const kept = shown.filter(one => roomOf(one.i, every) === every * step - GAP || isFine(one, every));
    return kept.length > 1 ? kept : shown;
  };
  const isClear = (shown, every) => {
    const seen = new Map();
    return shown.every(one => {
      if (!isFine(one, every)) return false;
      const text = looks(one.text);
      if (seen.has(text) && seen.get(text) !== one.name) return false;
      seen.set(text, one.name);
      return true;
    });
  };
  let every = 0, found = null;
  // Names that are not clear in that room get up to half of the picture, if that makes them clear.
  for (let room = 16; !found && room <= Math.max(WIDEST, width / 2); room += Math.max(4, step)) {
    const next = Math.max(1, Math.ceil(names.length / most), Math.ceil((room + GAP) / step));
    if (next === every) continue;
    every = next;
    for (const way of ways) {
      const shown = shownWith(way, every);
      if (isClear(shown, every)) { found = shown; break; }
    }
  }
  const numbered = !found;
  if (numbered) {
    every = Math.max(1, Math.ceil((ctx.measureText(`#${names.length}`).width + GAP) / step));
    found = shownWith(at => at.map(i => ({ text: `#${i + 1}`, lines: [`#${i + 1}`] })), 1).filter(one => !(one.i % every));
  }
  const labels = found.map(({ i, name, lines, text }) => ({ i, name, lines, isWhole: !numbered && text === oneLine(name) }));
  const listed = new Set(), key = [];
  // Where names with words are left out, all of them are listed with their places. Numbers and dates follow from their neighbours.
  const complete = labels.length < names.length && names.length <= LISTABLE && names.some(name => /\p{L}{2}/u.test(name));
  if (complete) names.forEach((name, i) => key.push([`#${i + 1}`, String(name)]));
  else for (const { i, name, isWhole } of labels) {
    if (isWhole || listed.has(name)) continue;
    listed.add(name);
    key.push([numbered ? `#${i + 1}` : '', name]);
  }
  return {
    labels, key, numbered, lineHeight, height: (Math.max(1, ...labels.map(label => label.lines.length)) - 1) * lineHeight,
    draw() {
      ctx.textAlign = 'center';
      for (const { i, name, lines } of labels) lines.forEach((line, k) => writeText(ctx, line, placeOf(i), y + k * lineHeight, numbered ? '' : name));
    },
  };
}
/** Plans and writes the names under a chart, and returns the plan. */
export function writeNames(ctx, names, options) {
  const plan = layoutNames(ctx, names, options);
  plan.draw();
  return plan;
}

/**
 * The list of full names under a chart, from `top` downwards, in as many columns as have room. `entries` are
 * [number or '', name, colour of a square or nothing]. Returns its height. It only measures when `draw` is false.
 */
export function drawKey(ctx, entries, { top, size = 14, ink, draw = true, most = 6000 }) {
  if (!entries.length) return 0;
  const left = 16, width = ctx.canvas.width - 2 * left, lineHeight = Math.round(size * 1.25), BETWEEN = 16;
  const widest = (texts, limit) => texts.reduce((wide, text) => Math.max(wide, Math.min(limit, ctx.measureText(text).width)), 0);
  const squares = entries.some(([, , color]) => color), numbers = widest(entries.map(([mark]) => mark), width / 3);
  const indent = (squares ? size + 6 : 0) + (numbers ? numbers + 8 : 0);
  const cell = widest(entries.map(([, name]) => oneLine(name).slice(0, 400)), width) + indent;
  const columns = Math.max(1, Math.min(4, Math.floor((width + BETWEEN) / (cell + BETWEEN)))), column = (width - BETWEEN * (columns - 1)) / columns;
  if (draw) { ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = ink; }
  let y = top + 8;
  for (let from = 0; from < entries.length; from += columns) {
    const row = entries.slice(from, from + columns).map(([mark, name, color]) => ({ mark, name, color, lines: wrapText(ctx, name, column - indent, { split: true }) }));
    const high = Math.max(...row.map(({ lines }) => lines.length)) * lineHeight + 4;
    if (y + high - top > most) {
      if (draw) ctx.fillText(`… and ${entries.length - from} more names`, left, y + size);
      return y + lineHeight + 8 - top;
    }
    if (draw) row.forEach(({ mark, name, color, lines }, i) => {
      let x = left + i * (column + BETWEEN);
      if (color) { ctx.fillStyle = color; ctx.fillRect(x, y + 2, size - 2, size - 2); ctx.fillStyle = ink; }
      if (squares) x += size + 6;
      if (mark) ctx.fillText(mark, x, y + size);
      if (numbers) x += numbers + 8;
      lines.forEach((line, k) => writeText(ctx, line, x, y + size + k * lineHeight, name));
    });
    y += high;
  }
  return y + 4 - top;
}
/**
 * What canvas.chartMarks holds for src/shared/chart-reading.js, from a list of { name, value, area: [x, y, width, height] }.
 */
export const areaMarks = list => ({
  count: list.length,
  get: i => ({ ...list[i], x: list[i].area[0] + list[i].area[2] / 2, y: list[i].area[1] }),
  find: (x, y) => list.findIndex(({ area: [left, top, width, height] }) => x >= left && x <= left + width && y >= top && y <= top + height),
});
/** The same for a chart with one bar or point for each name, however many there are: `place(i)` is where the name at i stands. */
export const columnMarks = ({ labels, values, left, slot, top, end, write, place }) => ({
  count: values.length,
  get(i) {
    const [x, y] = place(i);
    return { name: String(labels[i]), value: values[i] === null ? '' : write(values[i]), x, y };
  },
  find(x, y) {
    const i = Math.floor((x - left) / slot);
    return y >= top - 6 && y <= end && i >= 0 && i < values.length ? i : -1;
  },
});
