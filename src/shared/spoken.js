// What a screen reader says by itself while the user stays where they are.
import { resultNotes } from './results.js';

// While a dialog is open, VoiceOver knows nothing of the page behind it, and what changes there in the first 200 ms after it has
// closed is not read. `closedAt` is when the last one closed. After a question of the browser itself it takes twice as long.
const UNHEARD = 200;
let closedAt = -Infinity;
const isApple = () => /^(?:Mac|iP)/.test(navigator.platform);
// The lines for it stand in index.html beside the pages, because only a line that was there before its text changes is read
// out. Safari does not notice when a line gets the words back that it has just had, so two lines take turns. VoiceOver with
// Chrome does not read the same words again in either of them, unless a no-break space, which nobody hears, makes them others.
// After half a minute the words are gone, so that nobody finds them at the end of the page.
function speaker(id) {
  let timer, turn = 0, heard = [];
  return (words, wait = 100) => {
    const clear = () => { for (const line of document.querySelectorAll(`[data-says="${id}"] > p`)) line.textContent = ''; };
    clearTimeout(timer);
    clear();
    if (!words) return;
    let lines = linesFor(id);
    const speak = () => {
      // A dialog can have opened or closed since then.
      const known = lines, left = isApple() ? closedAt + 2 * UNHEARD - performance.now() : 0;
      lines = linesFor(id);
      if (left > 0 || lines !== known) { timer = setTimeout(speak, Math.max(left, 100)); return; }
      turn = 1 - turn;
      while (heard.includes(words)) words += '\u00a0';
      heard = [heard.at(-1), words];
      lines.children[turn].textContent = words;
      timer = setTimeout(clear, 30000);
    };
    timer = setTimeout(speak, wait);
  };
}
// VoiceOver does not read what changes behind an open dialog, so a dialog gets two lines of its own.
function linesFor(id) {
  const dialog = [...document.querySelectorAll('dialog[open], [aria-modal="true"]')].findLast(node => node.checkVisibility?.() ?? true);
  const known = [...document.querySelectorAll(`[data-says="${id}"]`)].find(lines => dialog ? dialog.contains(lines) : lines.parentElement === document.body);
  if (known) return known;
  const lines = document.createElement('div');
  lines.className = 'sr-only';
  lines.dataset.says = id;
  lines.innerHTML = '<p aria-live="polite"></p><p aria-live="polite"></p>';
  dialog.append(lines);
  return lines;
}
// Says `words` after `wait` milliseconds. Newer words take the place of those that still wait, and '' takes them back.
export const say = speaker('result');
// The same for messages that have nothing to do with the result of a tool, so that neither takes the place of the other.
export const sayMessage = speaker('message');

// Says what a screen reader misses in the status lines. One that gets the words back that it has is no change for it, for example
// "Wrong master password." after a second try. If that follows a click, Enter or a shortcut, the words are said once more.
// Firefox does that by itself. So are those that come as a dialog closes, on a Mac, an iPhone or an iPad.
export function sayMissed() {
  const isFirefox = navigator.userAgent.includes('Firefox/');
  if (isFirefox && !isApple()) return;
  if (isApple()) for (const name of ['alert', 'confirm', 'prompt']) {
    const question = window[name];
    window[name] = (...given) => { try { return question.apply(window, given); } finally { closedAt = performance.now() + UNHEARD; } };
  }
  let asked = -Infinity;
  const ask = event => { if (event.type === 'click' || event.key === 'Enter' || (event.ctrlKey || event.metaKey) && event.key.length === 1) asked = performance.now(); };
  for (const type of ['click', 'keydown']) document.addEventListener(type, ask, true);
  const isClosed = node => node.localName === 'dialog' ? !node.open : node.hidden && (node.matches('[aria-modal="true"]') || node.querySelector('[aria-modal="true"]'));
  new MutationObserver(records => {
    const before = new Map(), now = performance.now();
    for (const { type, target, removedNodes } of records) {
      if (type === 'attributes') { if (isClosed(target)) closedAt = now; }
      else if (!before.has(target) && target.matches('[role="status"]:not([data-says] > *)')) before.set(target, [...removedNodes].map(node => node.textContent).join(''));
    }
    for (const [line, words] of before) {
      const text = line.textContent.trim();
      if (!text) continue;
      const isRepeated = !isFirefox && now - asked < 10000 && line.textContent === words;
      asked = -Infinity;
      if ((isRepeated || isApple() && now - closedAt < UNHEARD) && line.checkVisibility()) sayMessage(text);
    }
  }).observe(document.body, { childList: true, subtree: true, attributeFilter: ['hidden', 'open'] });
}

const LONGEST = 200;
const cut = text => {
  if (text.length <= LONGEST) return text;
  const end = text.lastIndexOf(' ', LONGEST);
  return text.slice(0, end > LONGEST / 2 ? end : LONGEST) + '…';
};
const amount = (count, one, many = one + 's') => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;
function lineCount(text) {
  let count = 1;
  for (let at = text.indexOf('\n'); at >= 0 && at < text.length - 1; at = text.indexOf('\n', at + 1)) count++;
  return count;
}
// A result in a few words: figures and short texts as they are, and of everything longer how much there is. `size` puts a
// number of bytes into words. With `hidden`, the text and the figures are left out, because they hold a password or a key.
export function resultInWords(value, { size, hidden = false }) {
  const result = value == null ? {} : typeof value === 'object' ? value : { text: String(value) };
  const { stats, table, diff, text, files = [] } = result, parts = [];
  if (stats) parts.push(hidden ? amount(Object.keys(stats).length, 'value') : Object.entries(stats).map(([name, figure]) => `${name} ${figure}`).join(', '));
  if (table) parts.push(`Table with ${amount(table.rows.length, 'row')} and ${amount(table.headers.length, 'column')}`);
  if (diff) parts.push(amount(diff.filter(part => part.added || part.removed).length, 'change'));
  if (text != null) {
    const all = String(text), lines = lineCount(all);
    parts.push(!all.trim() ? 'The text is empty' : hidden || all.length > LONGEST || lines > 3 ? `Text with ${amount(lines, 'line')}` : all.trim());
  }
  if (files.length) parts.push(files.length > 1 ? amount(files.length, 'file') : `File ${files[0].name}, ${size(files[0].blob.size)}`);
  if (!parts.length) parts.push(result.swatches ? amount(result.swatches.length, 'color') : result.chart ? 'A chart' : result.canvas ? 'A picture' : result.html || result.preview ? 'A preview' : result.tree !== undefined ? 'A tree' : 'No output');
  const { notes, skipped } = resultNotes(result);
  if (skipped.length) notes.push(`${amount(skipped.length, 'entry', 'entries')} could not be read.`);
  const main = cut(parts.join('. '));
  return [`Result: ${main}${/[.!?…]$/.test(main) ? '' : '.'}`, cut(notes.join(' '))].filter(Boolean).join(' ');
}
