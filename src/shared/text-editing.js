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

const columns = space => { let width = 0; for (const sign of space) width += sign === '\t' ? 4 - width % 4 : 1; return width; };
const POINT = /^([-*+]|\d{1,9}[.)])(?=[ \t]|$)/, BOX = /^\[[ xX]\](?:[ \t]+|$)/;
const DEEPEST = 100; // quotes and points within each other, more are read as text
const RULE = /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const FENCE = /^(?:(`{3,})[^`]*|(~{3,}).*)$/s;
const DIVIDER = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?$/;
const DEFINITION = /^\[(?:\\.|[^[\]\\])+\]:[ \t]*(?:<[^<>]*>|[^\s<]\S*)(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*$/;
// Blocks of HTML: how one starts and how it ends. Without an end it goes on to the next empty line.
const HTML = [
  [/^<(?:script|pre|style|textarea)(?:\s|>|$)/i, /<\/(?:script|pre|style|textarea)>/i], [/^<!--/, /-->/], [/^<\?/, /\?>/], [/^<![a-z]/i, />/], [/^<!\[CDATA\[/, /\]\]>/],
  [/^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:\s|\/?>|$)/i],
];
const TAG = /^(?:<[a-z][a-z0-9-]*(?:\s+[a-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[a-z][a-z0-9-]*\s*>)\s*$/i;
// The cells of a table row as [start, end].
const cellsOf = (line, from) => Array.from(line.slice(from).matchAll(/(?:\\.|[^|\\]|\\$)+/gs), ({ 0: cell, index }) => [from + index, from + index + cell.length]).filter(([start, end]) => line.slice(start, end).trim());

// Where the settings at the start of a text end (see frontmatter.js), or 0.
function settingsEnd(text) {
  const start = text.match(/^\uFEFF?---[\t ]*\n(?![\t ]*\n)/)?.[0].length, rule = /^(?:---|\.\.\.)[\t ]*$/gm;
  rule.lastIndex = start ?? 0;
  const end = start && rule.exec(text);
  if (!end) return 0;
  const key = /^(?:[\p{L}\p{N}_][\p{L}\p{N}_.:/-]*|"[^"\n]*"|'[^'\n]*')[\t ]*:(?:\s|$)/u, lines = text.slice(start, end.index).split('\n').filter(line => line.trim() && !/^[\t ]*#/.test(line));
  const plain = lines.filter(line => !key.test(line) && !/^(?:[\t \]}]|-(?:\s|$))/.test(line)).length;
  return !lines.length || (key.test(lines[0]) && plain < lines.filter(line => key.test(line)).length) ? rule.lastIndex : 0;
}

// Reads a text line by line as Markdown does. For each line:
//   at, line       its place and content
//   kind           text, heading, underline (of a heading), fence (and the code in it), code (by indentation), table, rule,
//                  html, definition (of a link), settings or blank
//   goesOn         it belongs to the same block as the line before
//   from, to       the running text in it, behind all marks
//   quotes         the number of > on it
//   nested         it stands in a point of a list
// What follows is counted behind the first >, if the line begins with one:
//   body           place of that text, or 0
//   lead, width    the spaces it begins with, and their columns
//   items          the points that begin on this line: { mark, start, inside }, the columns of the mark and of the text
//   rest, column   place and column of what follows the marks of the points
export function* readLines(text) {
  const settings = settingsEnd(text);
  let stack = [], leaf = null, last = null; // open quotes and points, the open block, the line before
  for (let at = 0, next; at <= text.length; at = next) {
    const stop = lineEnd(text, at), line = text.slice(at, stop), row = { at, line, kind: 'text', goesOn: false, divider: false, from: 0, to: line.length, quotes: 0, nested: false, body: 0, split: false, lead: '', width: 0, items: [], rest: null, column: 0 };
    next = stop + 1;
    // `place` is read up to `column`. A tab can reach over the end of a mark, so `done` tells the column that is used up.
    let place = 0, column = 0, done = 0, base = 0, sign, signColumn, task = false;
    const look = () => { for (sign = place, signColumn = column; line[sign] === ' ' || line[sign] === '\t'; sign++) signColumn += line[sign] === '\t' ? 4 - signColumn % 4 : 1; };
    const lead = () => { row.width = signColumn - base; row.lead = line.slice(place, sign); };
    const freeze = () => { if (row.rest === null) { row.rest = sign; row.column = signColumn - base; } };
    const quote = first => {
      if (!first) freeze();
      place = sign + 1;
      column = done = signColumn + 1;
      if (line[place] === ' ' || line[place] === '\t') { done++; if (line[place] === ' ' || column % 4 === 3) { place++; column++; } }
      row.quotes++;
      task = false;
      look();
      if (first) { row.body = place; base = done; lead(); row.split = done > column; }
    };
    look();
    lead();
    if (at < settings) { freeze(); yield Object.assign(row, { kind: 'settings', goesOn: at > 0 }); continue; }
    let depth = 0;
    for (; depth < stack.length; depth++) {
      const holder = stack[depth], blank = sign === line.length;
      if (holder.quote) { if (line[sign] !== '>' || signColumn - done > 3) break; quote(!depth); }
      else if (blank) { if (holder.empty) break; }
      else if (signColumn - done >= holder.width) { done += holder.width; holder.empty = false; }
      else break;
    }
    const all = depth === stack.length, close = () => { if (stack.length > depth) stack.length = depth; leaf = null; };
    const inFrame = () => !stack.some((holder, i) => holder.quote && i);
    const block = (kind, more) => { close(); row.kind = kind; if (more) leaf = { kind, ...more }; };
    if (!all && leaf?.kind !== 'text') close();
    if (sign === line.length) {
      if (!all || (leaf && ['text', 'table'].includes(leaf.kind)) || (leaf?.kind === 'html' && !leaf.end)) close();
      row.kind = leaf?.kind === 'fence' || leaf?.kind === 'html' ? leaf.kind : 'blank';
      row.goesOn = row.kind !== 'blank';
    } else if (all && (leaf?.kind === 'fence' || leaf?.kind === 'html')) {
      row.kind = leaf.kind;
      row.goesOn = true;
      const rest = line.slice(sign).trimEnd();
      if (leaf.kind === 'html' ? leaf.end?.test(rest) : signColumn - done < 4 && rest.length >= leaf.sign.length && rest === leaf.sign[0].repeat(rest.length)) leaf = null;
    } else for (;;) {
      const rest = line.slice(sign), paragraph = leaf?.kind === 'text', own = paragraph && depth === stack.length;
      if (!rest) { row.kind = 'blank'; break; }
      if (signColumn - done > 3) {
        if (paragraph) { row.goesOn = true; break; }
        row.goesOn = leaf?.kind === 'code';
        block('code', {});
        break;
      }
      if (rest[0] === '>' && stack.length < DEEPEST) { close(); quote(!depth); stack.push({ quote: true }); depth++; continue; }
      if (own && /^(?:=+|-+)[ \t]*$/.test(rest)) { block('underline'); row.goesOn = true; break; }
      if (RULE.test(rest)) { block('rule'); break; }
      const [mark] = (stack.length < DEEPEST && rest.match(POINT)) || [];
      // Within a paragraph an empty point or a number other than 1 is text.
      if (mark && !(own && (!rest.slice(mark.length).trim() || (/\d/.test(mark) && Number.parseInt(mark, 10) !== 1)))) {
        close();
        const start = signColumn, before = done;
        place = sign + mark.length;
        column = done = signColumn + mark.length;
        look();
        const empty = sign === line.length, gap = signColumn - column;
        if (empty || gap > 4) done++; else { place = sign; column = done = signColumn; }
        if (inFrame()) row.items.push({ mark, start: start - base, inside: done - base });
        stack.push({ width: done - before, empty });
        depth++;
        task = true;
        continue;
      }
      const head = rest.match(/^#{1,6}(?:[ \t]+|$)/)?.[0], fence = rest.match(FENCE);
      if (head) {
        block('heading');
        row.from = sign + head.length;
        const end = line.slice(row.from).trimEnd().match(/^(.*?)(?:(?:^|[ \t])#+)?$/s)[1];
        row.to = row.from + end.length;
        break;
      }
      if (fence) { block('fence', { sign: fence[1] || fence[2] }); break; }
      const html = rest[0] === '<' && (HTML.find(([start]) => start.test(rest)) || (!paragraph && TAG.test(rest) && []));
      if (html) { block('html', html[1]?.test(rest) ? null : { end: html[1] }); break; }
      if (!paragraph && DEFINITION.test(rest)) { block('definition'); break; }
      if (own && rest.includes('|') && DIVIDER.test(rest.trimEnd()) && last.kind === 'text' && cellsOf(line, sign).length === cellsOf(last.line, last.from).length) {
        Object.assign(last, { kind: 'table', goesOn: false });
        block('table', {});
        Object.assign(row, { goesOn: true, divider: true });
        break;
      }
      if (leaf?.kind === 'table') { row.kind = 'table'; row.goesOn = true; break; }
      if (paragraph) row.goesOn = true; else block('text', {});
      break;
    }
    freeze();
    // The leading tabs behind a > are counted from the start of the line. Code keeps them.
    if (row.body && (row.split || (row.kind !== 'fence' && row.lead.includes('\t')))) row.lead = ' '.repeat(row.width);
    row.nested = stack.some(holder => !holder.quote);
    row.from ||= sign + (task ? line.slice(sign).match(BOX)?.[0].length ?? 0 : 0);
    if (last) yield last; // only now, because the line below decides whether a line is the head of a table
    last = row;
  }
  if (last) yield last;
}

// The spaces at the start of a line, moved by some columns. A tab within the first `inside` columns becomes spaces.
const moved = (lead, by, inside) => !by ? lead
  : lead.slice(0, inside).includes('\t') ? ' '.repeat(Math.max(0, columns(lead) + by))
    : by > 0 ? ' '.repeat(by) + lead : lead.slice(-by);

// Turns the selected lines into headings, points of a list or a quote. A mark that is there already is exchanged. Points of a
// list stay below the point they belong to, also those behind the selection. Lines that go on with a point stay in it, and
// code, tables and the like keep their text. A quote can hold a list, so there the marks of the list stay.
// Returns null when the selection has no line that can get a mark.
export function markLines(text, start, end, kind) {
  const { from, to } = selectedLines(text, start, end), every = !text.slice(from, to).trim(), heading = { h1: '# ', h2: '## ' }[kind];
  // First the points: which line belongs to which one, and how far their lines can move without becoming something else.
  const above = [], entries = [], started = { numbers: 0 };
  let before = null, used = 0; // the entry of the line before, and the entries up to the last line that is not blank
  const limit = (point, slack, room) => { if (point) { point.slack = Math.min(point.slack, slack); point.room = Math.min(point.room, Math.max(0, room)); } };
  const pointOf = (mark, start, inside, chosen, parent, sameLine, code) => ({ mark, start, inside, chosen, parent, sameLine, code, slack: Infinity, room: Infinity, numbers: 0, own: '', newStart: 0, newInside: 0, by: 0 });
  for (const row of readLines(text)) {
    if (row.at + row.line.length < from) continue;
    const chosen = row.at <= to, entry = { row, chosen, items: [], parent: undefined, plain: undefined, blank: false, cut: false, fixed: false, more: false }, more = row.goesOn && row.kind !== 'text';
    if (more && row.kind !== 'code' && (!before || before.cut)) entry.cut = true; // its block began in front of the selection
    else if (!row.line.slice(row.rest).trim() && !row.items.length && !(chosen && every)) { entry.blank = true; entries.push(entry); continue; }
    else if (more && before?.fixed) entry.fixed = true;
    else if (more && row.kind !== 'code' && before.plain) Object.assign(entry, { plain: before.plain, more });
    else {
      while (above.length && row.width < above.at(-1).inside) above.pop();
      const parent = entry.parent = above.at(-1), further = row.width - (parent?.inside ?? 0);
      let { items } = row;
      if (!items.length && ((row.kind === 'text' && row.goesOn && further < 4) || (row.kind === 'code' && !parent?.mark && (!row.goesOn || before?.items.length)))) {
        // A point to whoever reads the text, although Markdown takes it for more of the paragraph or for code.
        const [, mark, gap] = row.line.slice(row.rest).match(/^([-*+]|\d{1,9}[.)])([ \t]+)(?=\S)/) || [];
        if (mark) { items = [{ mark, start: row.width, inside: row.width + mark.length + gap.length }]; row.rest += mark.length + gap.length; row.column = items[0].inside; row.from = row.rest + (row.line.slice(row.rest).match(BOX)?.[0].length ?? 0); }
      }
      if (!chosen && (!parent?.mark || !row.body !== !before.row.body)) break; // of no chosen point, or outside of its quote
      if (items.length) {
        limit(parent, further, 3 - further);
        entry.items = items.map((item, i) => { const point = pointOf(item.mark, item.start, item.inside, chosen, above.at(-1), i > 0); above.push(point); return point; });
      } else if (parent?.mark) {
        if (row.kind === 'code') limit(parent, 0, 0);
        else if (row.goesOn) limit(parent, further > 3 && !more ? further - 4 : further, Infinity);
        else limit(parent, further, 3 - further);
      } else if (['settings', 'definition', 'rule'].includes(row.kind) || (kind === 'task' && ['fence', 'table', 'html'].includes(row.kind))) entry.fixed = true;
      else if (row.kind === 'code' && parent && !parent.code) Object.assign(entry, { plain: parent, more: true }); // it goes on with the line above
      else {
        limit(parent, further, 3 - further);
        entry.plain = pointOf(undefined, row.width, row.width + 2, chosen, parent, false, row.kind === 'code');
        above.push(entry.plain);
      }
    }
    entries.push(entry);
    used = entries.length;
    before = entry;
  }
  while (entries.length > used && !entries.at(-1).chosen) entries.pop();
  // Lines with four spaces are code, unless nothing else was selected.
  if (entries.some(entry => entry.chosen && !entry.blank && !entry.plain?.code)) for (const entry of entries) if (entry.plain?.code) entry.fixed = true;
  // Then the new lines.
  let changed = false;
  const place = point => {
    point.own = !point.chosen ? point.mark + ' '.repeat(point.inside - point.start - point.mark.length) : kind === 'ol' ? `${(point.parent || started).numbers += 1}. ` : '- ';
    point.newStart = point.sameLine ? point.parent.newInside + point.start - point.parent.inside : point.start + (point.parent?.by || 0);
    point.newInside = point.newStart + point.own.length;
    const need = point.newInside - point.inside;
    point.by = Math.min(Math.max(0, need - point.slack), need + point.room);
    changed ||= point.chosen;
  };
  const boxed = content => (kind === 'task' ? (content.match(BOX)?.[0].slice(0, 3) || '[ ]') + ' ' : '') + content.replace(BOX, '');
  const boxable = row => !['heading', 'fence', 'table', 'html', 'code', 'rule'].includes(row.kind); // a box stands only in front of text
  const listLine = ({ row, blank, cut, fixed, plain, more, items, parent }) => {
    const { line, body, lead } = row;
    if (cut || fixed) return line;
    if (blank) return line.slice(body);
    if (more) return moved(lead, plain.newInside - plain.start, 0) + line.slice(row.rest);
    [...items, ...plain ? [plain] : []].forEach(place);
    const edge = moved(lead, parent?.by, parent?.inside);
    if (plain) {
      const content = line.slice(row.kind === 'heading' ? row.from : row.rest);
      return edge + plain.own + boxed(row.kind === 'heading' ? content.replace(/^(?:[-*+]|\d{1,9}[.)])[ \t]+/, '') : content);
    }
    if (!items.length) return edge + line.slice(row.rest);
    const marks = items.map((item, i) => (i ? ' '.repeat(item.start - items[i - 1].inside) : '') + item.own).join(''), content = line.slice(row.rest);
    return edge + marks + ' '.repeat(content ? row.column - items.at(-1).inside : 0) + (items[0].chosen && boxable(row) ? boxed(content) : content);
  };
  const quoteLine = ({ row, cut, blank }) => {
    const { line, body } = row;
    if (row.kind === 'settings' || cut) return line;
    changed = true;
    if (blank) return '>';
    if (row.quotes && body) return row.split ? line : '> ' + line.slice(body);
    return '> ' + (row.kind === 'heading' && !row.nested ? line.slice(row.from) : line);
  };
  const headingLine = ({ row, blank, chosen, cut, fixed, more }) => {
    const { line } = row;
    if (!chosen && row.kind !== 'underline') return line;
    if (blank) return line.slice(row.body);
    if (row.kind === 'underline' && !cut) return null; // the line above has a mark now
    if (['fence', 'table', 'rule', 'html', 'definition', 'settings', 'underline'].includes(row.kind) || (row.kind === 'code' && (row.nested || fixed || more))) return line;
    changed = true;
    return heading + line.slice(row.from);
  };
  const lineOf = heading ? headingLine : kind === 'quote' ? quoteLine : listLine, made = entries.map(entry => ({ entry, line: lineOf(entry) })).filter(({ line }) => line !== null);
  if (!changed) return null;
  const last = entries.at(-1).row, insert = made.map(({ line }) => line).join('\n');
  return { from, to: last.at + last.line.length, insert, start: from, end: from + made.filter(({ entry }) => entry.chosen).map(({ line }) => line).join('\n').length };
}

// The place [start, end] of a text, widened over marks such as ** that stand on one side of it only within the place:
// "one**" behind ** becomes "**one**". So a second pair of marks does not cross the first.
const turned = signs => [...signs].reverse().join('');
const lastSigns = text => { let at = text.length; while (at && '*_~`'.includes(text[at - 1])) at--; return text.slice(at); };
function evenOut(text, [start, end]) {
  const part = text.slice(start, end), lead = part.match(/^[*_~`]*/)[0], tail = lastSigns(part.slice(lead.length));
  if (tail.length > lead.length && tail.startsWith(turned(lead))) {
    const missing = turned(tail.slice(lead.length));
    if (text.startsWith(missing, start - missing.length)) return [start - missing.length, end];
  } else if (lead.length > tail.length && lead.endsWith(turned(tail))) {
    const missing = turned(lead.slice(0, lead.length - tail.length));
    if (text.startsWith(missing, end)) return [start, end + missing.length];
  }
  return [start, end];
}
// Marks in code are shown as they are, so code goes into other marks and other marks go around code.
function besideCode(text, [start, end], sign) {
  if (sign === '`') while (end - start > 2 && /[*_~]/.test(text[start]) && text[start] === text[end - 1]) { start++; end--; }
  else if (text[start - 1] === '`' && text[end] === '`') return [start - 1, end + 1];
  return [start, end];
}

// Puts marks such as ** around the selected text. Markdown accepts them only directly at the text, and only within one
// paragraph, heading or point. So spaces and the marks of lines stay outside, and each part gets marks of its own. Code,
// tables, rules and the like get none, except the cells of a table when nothing else is selected.
// Without selected text a sample is inserted. Returns null when the selection has no text that can get marks.
export function markText(text, start, end, sign, sample) {
  if (!text.slice(start, end).trim()) return { from: end, to: end, insert: sign + sample + sign, start: end + sign.length, end: end + sign.length + sample.length };
  const running = [], cells = [];
  let open = false;
  const clip = (first, last) => {
    first = Math.max(first, start);
    const part = text.slice(first, Math.min(last, end));
    return part.trim() ? [first + part.length - part.trimStart().length, first + part.trimEnd().length] : null;
  };
  for (const { at, line, kind, goesOn, from, to, quotes, divider } of readLines(text)) {
    if (at + line.length < start) continue;
    if (at >= end) break;
    const place = kind === 'text' || kind === 'heading' ? clip(at + from, at + to) : null;
    if (place) { if (open && goesOn && !quotes) running.at(-1)[1] = place[1]; else running.push(place); }
    if (kind === 'table' && !divider) cells.push(...cellsOf(line, from).map(([first, last]) => clip(at + first, at + last)).filter(Boolean));
    open = Boolean(place);
  }
  let parts = running.length ? running : cells;
  if (!parts.length) return null;
  parts = parts.map(part => { const whole = evenOut(text, part); return parts.length > 1 || whole.join() !== part.join() || sign !== '`' ? besideCode(text, whole, sign) : part; });
  const first = Math.min(start, parts[0][0]), last = Math.max(end, parts.at(-1)[1]);
  let insert = '', done = first;
  for (const [from, to] of parts) { insert += text.slice(done, from) + sign + text.slice(from, to) + sign; done = to; }
  return { from: first, to: last, insert: insert + text.slice(done, last), start: parts[0][0] + sign.length, end: first + insert.length - sign.length };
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
