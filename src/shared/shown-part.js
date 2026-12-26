import { cannotWrap, nextLongWord, steadyFont } from './direction.js';

// A browser needs about 10 seconds to lay out a text of 30 million characters, and nothing else works meanwhile. So the page shows the
// first million of such a text, or a tenth of that where the font changes with every word, which takes far longer. Copying, files and
// the next tool always get all of it.
export const SHOWN = 1000000;
// Where to cut `text`: in front of a line break if there is one near, and never within a character.
export function cutPlace(text) {
  if (text.length <= SHOWN * 0.11) return text.length;
  const most = steadyFont(text) ? SHOWN / 10 : SHOWN;
  if (text.length <= most * 1.1) return text.length;
  const line = text.lastIndexOf('\n', most);
  return line > most * 0.9 ? line : most - /[\ud800-\udbff]/.test(text[most - 1]);
}
// Cuts the long texts in a part of the page, for example a cell of a table, and says so behind them.
export function cutLongTexts(root, except = '.text-output') {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), long = [];
  while (walker.nextNode()) if (cutPlace(walker.currentNode.data) < walker.currentNode.length && !walker.currentNode.parentElement.closest(except)) long.push(walker.currentNode);
  for (const node of long) {
    const place = cutPlace(node.data), note = document.createElement('small');
    note.className = 'muted';
    note.textContent = ` … ${(node.length - place).toLocaleString('en-US')} more characters are not shown here.`;
    node.data = node.data.slice(0, place);
    node.after(note);
  }
}
// The letters of the font for ordinary text stand closer to some letters than to others. Chromium works that out again for the rest of a word
// whenever a line ends in it: 37 seconds for 50,000 dollar signs in a message. So long words go without it.
export function easeLongWords(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const { data, parentElement } = walker.currentNode;
    // Those have the font for code, and showDirection() looks after them.
    if (data.length < 2000 || parentElement.closest('.text-output, .diff-output')) continue;
    if (nextLongWord(data, 2000)) parentElement.style.fontKerning = 'none';
    if (cannotWrap(data)) Object.assign(parentElement.style, { whiteSpace: 'pre', overflowX: 'auto' });
    const font = steadyFont(data, 'sans-serif');
    if (font) parentElement.style.fontFamily = font;
  }
}
