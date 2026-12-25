// What a screen reader says by itself while the user stays where they are.
import { resultNotes } from './results.js';

let timer;
// Says `words` after `wait` milliseconds. Newer words take the place of those that still wait, and '' takes them back. The
// line for them stands in index.html beside the pages, because only a line that was there before its text changes is read out.
export function say(words, wait = 100) {
  const line = document.querySelector('#spoken');
  clearTimeout(timer);
  line.textContent = ''; // So that the same words are a change, too.
  if (words) timer = setTimeout(() => { line.textContent = words; }, wait);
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
