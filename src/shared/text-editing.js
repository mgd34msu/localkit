// Editing plain text, as in Text Studio: what changed between two texts, undo history, places of lines,
// indenting, lists and searching. No page access.
import { UNSPACED } from './words.js';

// ---- What changed

const PIECE = 8192;
function sameStart(a, b, most) {
  let at = 0;
  while (at + PIECE <= most && a.slice(at, at + PIECE) === b.slice(at, at + PIECE)) at += PIECE;
  while (at < most && a.charCodeAt(at) === b.charCodeAt(at)) at++;
  return at;
}
function sameEnd(a, b, most) {
  let length = 0;
  while (length + PIECE <= most && a.slice(a.length - length - PIECE, a.length - length) === b.slice(b.length - length - PIECE, b.length - length)) length += PIECE;
  while (length < most && a.charCodeAt(a.length - length - 1) === b.charCodeAt(b.length - length - 1)) length++;
  return length;
}
// A short piece of a long text keeps the whole long text in memory. A copy does not.
export const pieceOf = (text, from, to) => to - from > text.length / 2 ? text.slice(from, to) : (' ' + text.slice(from, to)).slice(1);
const insidePair = (text, at) => at > 0 && at < text.length && /[\ud800-\udbff]/.test(text[at - 1]) && /[\udc00-\udfff]/.test(text[at]);

// The change that turns one text into the other: { at, removed, inserted }, or null when they are equal. `caret` is
// the place of the cursor after the change. It tells which of several equal letters is the new one.
export function textEdit(before, after, caret = after.length) {
  if (before === after) return null;
  const most = Math.min(before.length, after.length);
  let tail = Math.min(after.length - caret, most);
  if (before.slice(before.length - tail) !== after.slice(after.length - tail)) tail = sameEnd(before, after, most);
  let at = sameStart(before, after, most - tail);
  tail += sameEnd(before.slice(0, before.length - tail), after.slice(0, after.length - tail), most - at - tail);
  if (insidePair(before, at) || insidePair(after, at)) at--;
  if (insidePair(before, before.length - tail) || insidePair(after, after.length - tail)) tail--;
  return { at, removed: pieceOf(before, at, before.length - tail), inserted: pieceOf(after, at, after.length - tail) };
}
// Carries out a change, or takes it back.
export const applyEdit = (text, { at, removed, inserted }, back = false) => back
  ? text.slice(0, at) + removed + text.slice(at + inserted.length)
  : text.slice(0, at) + inserted + text.slice(at + removed.length);

// ---- Undo

// The history of one text. A step is a change with whatever else belongs to it, such as the selection. Changes made after
// an undo start a new branch, as in any editor. The steps they cut off stay, and bringBack() leads there again, so
// nothing that was typed is lost.
//   add(step)          a step of its own
//   type(step)         typing: joins the step before within a word, without a pause and at the same place
//   undo(), redo()     the step to take back or to repeat, or null
//   bringBack()        { back, forth }, the steps to take back and then to repeat to get to the end of the branch that
//                      was cut off last, or null. Calling it again leads to the branch before that, and so on.
// `most` limits the characters that all steps hold together. The oldest steps go first.
export function createTextHistory({ pause = 1000, most = 256e6 } = {}) {
  let current, left, size, open, typedAt;
  const reset = () => { current = { parent: null, next: null }; left = []; size = 0; open = false; typedAt = 0; };
  reset();
  const weigh = step => step.removed.length + step.inserted.length + 100;
  const endOf = node => { while (node.next) node = node.next; return node; };
  const trim = () => {
    while (size > most && current.parent?.parent) {
      let first = current;
      while (first.parent.parent) first = first.parent;
      // `first` becomes the start. Its own change and the branches beside it go.
      const kept = new Set();
      for (const end of [endOf(current), ...left]) {
        const path = [];
        let node = end;
        while (node && node !== first) { path.push(node); node = node.parent; }
        if (node) path.forEach(item => kept.add(item));
      }
      left = left.filter(end => kept.has(end));
      Object.assign(first, { parent: null, step: null });
      size = 0;
      kept.forEach(node => { size += weigh(node.step); });
    }
  };
  function add(step) {
    if (current.next) left.push(endOf(current));
    const node = { parent: current, next: null, step };
    current = current.next = node;
    size += weigh(step);
    open = false;
    trim();
  }
  // The joined step, or null when a new one has to begin.
  const join = (last, step) => {
    if (/\s\S/.test(step.inserted)) return null; // several words at once, by dictation for example
    const inserts = !step.removed, deletes = !step.inserted, wordEnds = (a, b) => /\s$/.test(a) && /^\S/.test(b);
    if (inserts && last.inserted && last.at + last.inserted.length === step.at) return wordEnds(last.inserted, step.inserted) ? null : { inserted: last.inserted + step.inserted };
    if (!deletes || last.inserted) return null;
    if (step.at + step.removed.length === last.at) return /\s$/.test(step.removed) && /^\S/.test(last.removed) ? null : { at: step.at, removed: step.removed + last.removed };
    return step.at === last.at && !wordEnds(last.removed, step.removed) ? { removed: last.removed + step.removed } : null;
  };
  function type(step, now = Date.now()) {
    const joined = open && now - typedAt < pause ? join(current.step, step) : null;
    if (joined) { Object.assign(current.step, joined, { after: step.after }); size += weigh(step) - 100; } else add(step);
    open = true;
    typedAt = now;
  }
  return {
    reset, add, type,
    seal() { open = false; },
    undo() {
      if (!current.parent) return null;
      const { step } = current;
      current.parent.next = current;
      current = current.parent;
      open = false;
      return step;
    },
    redo() {
      if (!current.next) return null;
      current = current.next;
      open = false;
      return current.step;
    },
    bringBack() {
      if (!left.length) return null;
      const target = left.pop(), path = new Set(), back = [], forth = [];
      left.unshift(endOf(current));
      for (let node = target; node; node = node.parent) path.add(node);
      for (; !path.has(current); current = current.parent) back.push(current.step);
      for (let node = target; node !== current; node = node.parent) { forth.unshift(node.step); node.parent.next = node; }
      current = target;
      open = false;
      return { back, forth };
    },
    get canBringBack() { return left.length > 0; },
    get size() { return size; },
  };
}

// ---- Lines

// Knows where each line of a long text begins, also after changes, without reading the whole text again. `rows` has room
// for one number per line, which is 0 for new and changed lines.
export function createLineIndex() {
  let starts = new Uint32Array(1), rows = new Uint32Array(1), count = 1, length = 0;
  const lineAt = offset => {
    let low = 0, high = count - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= offset) low = middle; else high = middle - 1;
    }
    return low;
  };
  const breaks = (text, add) => { for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) add(at); };
  return {
    lineAt,
    get count() { return count; },
    get rows() { return rows; },
    start: line => starts[line],
    end: line => line + 1 < count ? starts[line + 1] - 1 : length, // without the line break
    replace({ at, removed, inserted }) {
      const line = lineAt(at), found = [];
      let gone = 0;
      breaks(removed, () => gone++);
      breaks(inserted, place => found.push(at + place + 1));
      const from = line + 1 + gone, to = line + 1 + found.length, total = count - gone + found.length;
      if (total > starts.length) {
        const grow = list => { const larger = new Uint32Array(Math.ceil(total * 1.5) + 64); larger.set(list.subarray(0, count)); return larger; };
        [starts, rows] = [grow(starts), grow(rows)];
      }
      starts.copyWithin(to, from, count);
      rows.copyWithin(to, from, count);
      const moved = inserted.length - removed.length;
      for (let i = to; i < total; i++) starts[i] += moved;
      found.forEach((place, i) => { starts[line + 1 + i] = place; });
      rows.fill(0, line, to);
      count = total;
      length += moved;
    },
  };
}

// Commands return a change of the text and the selection after it: { from, to, insert, start, end }.
const lineStart = (text, at) => at ? text.lastIndexOf('\n', at - 1) + 1 : 0;
const lineEnd = (text, at) => { const end = text.indexOf('\n', at); return end < 0 ? text.length : end; };
// The whole lines of a selection. A line in which only its start is selected does not count.
export function selectedLines(text, start, end) {
  if (end > start && text[end - 1] === '\n') end--;
  return { from: lineStart(text, start), to: lineEnd(text, end) };
}
// Replaces the start of each selected line. `startOf(line)` returns [length of the old start, new start].
function changeStarts(text, start, end, startOf) {
  const { from, to } = selectedLines(text, start, end), result = [];
  let at = from, moved = 0, newStart = start, newEnd = end;
  for (const line of text.slice(from, to).split('\n')) {
    const [old, fresh] = startOf(line);
    // A place in front of the text moves with it, one at the very start stays.
    const shift = place => place <= at ? 0 : place < at + old ? Math.max(fresh.length, 0) - (place - at) : fresh.length - old;
    if (start >= at) newStart = start + moved + shift(start);
    if (end >= at) newEnd = end + moved + shift(end);
    result.push(fresh + line.slice(old));
    moved += fresh.length - old;
    at += line.length + 1;
  }
  if (end > to) newEnd = end + moved;
  return { from, to, insert: result.join('\n'), start: newStart, end: Math.max(newStart, newEnd) };
}
export function indentLines(text, start, end, size) {
  const spaces = ' '.repeat(size);
  if (start === end) return { from: start, to: end, insert: spaces, start: start + size, end: start + size };
  const { from, to } = selectedLines(text, start, end), blank = !text.slice(from, to).trim();
  return changeStarts(text, start, end, line => [0, line.trim() || blank ? spaces : '']);
}
export const outdentLines = (text, start, end, size) => changeStarts(text, start, end, line => [line.match(new RegExp(`^(?: {0,${size - 1}}\\t| {1,${size}})`))?.[0].length ?? 0, '']);

// What Enter does inside a Markdown list: the next line gets the mark of the list, and an empty item ends the list.
// Returns null outside a list.
export function continueList(text, caret) {
  const from = lineStart(text, caret), line = text.slice(from, caret);
  const [, indent, mark, gap, task, body] = line.match(/^(\s*)([-*+]|\d{1,15}[.)])(\s+)(\[[ xX]\]\s+)?(.*)$/) || [];
  if (mark === undefined) return null;
  if (!body.trim() && !text.slice(caret, lineEnd(text, caret)).trim()) return { from, to: caret, insert: indent, start: from + indent.length, end: from + indent.length };
  const next = /\d/.test(mark) ? Number.parseInt(mark, 10) + 1 + mark.slice(-1) : mark;
  const insert = '\n' + indent + next + gap + (task ? '[ ] ' : '');
  return { from: caret, to: caret, insert, start: caret + insert.length, end: caret + insert.length };
}

// ---- Formatting Markdown

// A line in parts: its indentation, the mark of a heading or a quote, the mark of a list with the spaces behind it, the
// box of a task, and the text.
const LINE = /^([ \t]*)(#{1,6}[ \t]+|>[ \t]?)?(?:([-*+]|\d{1,9}[.)])([ \t]+|$)(\[[ xX]\](?:[ \t]+|$))?)?(.*)$/s;
const columns = space => { let width = 0; for (const sign of space) width += sign === '\t' ? 4 - width % 4 : 1; return width; };

// Turns the selected lines into headings, list items or a quote. A mark that is there already is exchanged. Points of a
// list stay below the point they belong to, and lines that go on with a point stay as they are. A quote can hold a list,
// so there the marks of the list stay.
export function markLines(text, start, end, kind) {
  const { from, to } = selectedLines(text, start, end), list = text.slice(from, to).split('\n'), all = !text.slice(from, to).trim();
  const top = { numbers: 0 }, above = []; // the points that the present line may belong to
  const insert = list.map(line => {
    let [, indent, sign = '', mark, gap = '', box = '', body] = line.match(LINE);
    if (kind === 'quote') return line.trim() || all ? '> ' + (sign ? line.slice(indent.length + sign.length) : line) : '>';
    if (!line.trim() && !all) return line;
    // In "# 1. Aims" the number is part of the heading.
    if (kind === 'h1' || kind === 'h2') return (kind === 'h1' ? '# ' : '## ') + (sign.startsWith('#') ? line.slice(indent.length + sign.length) : body);
    const width = columns(indent);
    while (above.length && width < above.at(-1).inside) above.pop();
    const parent = above.at(-1);
    if (parent) indent += ' '.repeat(Math.max(0, parent.insideNow - width));
    if (parent?.mark && !mark && !sign) return indent + body;
    const own = kind === 'ol' ? `${(parent || top).numbers += 1}. ` : '- ';
    above.push({ mark, numbers: 0, inside: width + (mark && !sign ? mark.length + (gap.length < 5 ? gap.length || 1 : 1) : 2), insideNow: columns(indent) + own.length });
    return indent + own + (kind === 'task' ? (box.slice(0, 3) || '[ ]') + ' ' : '') + body;
  }).join('\n');
  return { from, to, insert, start: from, end: from + insert.length };
}

// Puts marks such as ** around the selected text. Markdown accepts them only directly at the text, and only within one
// paragraph, heading or list item. So spaces and the marks of lines stay outside, and each part gets marks of its own.
// Without selected text a sample is inserted.
export function markText(text, start, end, sign, sample) {
  const chosen = text.slice(start, end), wrap = part => sign + part + sign;
  const parts = []; // [start, end] of the texts that get marks
  let at = 0, open = false;
  chosen.split('\n').forEach((line, i) => {
    const before = i ? '' : text.slice(lineStart(text, start), start);
    const [, indent, head = '', mark = '', gap = '', box = ''] = (before + line).match(LINE);
    const skip = Math.max(0, indent.length + head.length + mark.length + gap.length + box.length - before.length), body = line.slice(skip);
    if (body.trim()) {
      const first = at + skip + body.length - body.trimStart().length, last = at + skip + body.trimEnd().length;
      if (open && !head && !mark) parts.at(-1)[1] = last; else parts.push([first, last]);
    }
    open = Boolean(body.trim()) && !head.startsWith('#');
    at += line.length + 1;
  });
  if (!parts.length) return { from: end, to: end, insert: wrap(sample), start: end + sign.length, end: end + sign.length + sample.length };
  let insert = '', done = 0;
  for (const [first, last] of parts) { insert += chosen.slice(done, first) + wrap(chosen.slice(first, last)); done = last; }
  const rest = chosen.slice(done);
  return { from: start, to: end, insert: insert + rest, start: start + parts[0][0] + sign.length, end: start + insert.length - sign.length };
}

// ---- Searching

const wordSign = /[\p{L}\p{N}\p{M}_]/u, unspaced = new RegExp(`[${UNSPACED}]`, 'u');
const signBefore = (text, at) => at > 1 && insidePair(text, at - 1) ? text.slice(at - 2, at) : text[at - 1] ?? '';
const signAfter = (text, at) => at < text.length ? String.fromCodePoint(text.codePointAt(at)) : '';
let segmenter;
// Whether a word may end or begin here. In Chinese, Japanese or Thai a dictionary decides, because words are not separated.
function wordBorder(text, at) {
  const before = signBefore(text, at), after = signAfter(text, at);
  if (!wordSign.test(before) || !wordSign.test(after)) return true;
  if (!unspaced.test(before) && !unspaced.test(after)) return false;
  if (typeof Intl === 'undefined' || !Intl.Segmenter) return true;
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'word' });
  let from = Math.max(lineStart(text, at), at - 40);
  if (insidePair(text, from)) from--;
  return segmenter.segment(text.slice(from, Math.min(lineEnd(text, at), at + 40))).containing(at - from)?.index === at - from;
}
// The places of a word or phrase as { start, end }. Capital and small letters count as the same unless `caseSensitive`.
// With `word` the letters around it have to belong to other words, in any script.
export function findMatches(text, wanted, { caseSensitive = false, word = false } = {}) {
  const found = [];
  if (!wanted) return found;
  const pattern = new RegExp(wanted.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'), caseSensitive ? 'gu' : 'giu');
  for (let match; (match = pattern.exec(text));) {
    const start = match.index, end = start + match[0].length;
    if (!word || (wordBorder(text, start) && wordBorder(text, end))) found.push({ start, end });
    else pattern.lastIndex = start + signAfter(text, start).length;
  }
  return found;
}
