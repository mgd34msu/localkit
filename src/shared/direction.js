// On which side the lines of a text begin. Hebrew and Arabic run from the right. And which text must not wrap.
//
//   ownDirection(text)      whether each line of the text has to begin on the side where its first letter belongs
//   setDirection(control)   gives a text field with the attribute data-direction this style, or takes it away. main.js calls it
//                           for everything that is typed. Call it after the page has put a text into such a field.
//   showDirection(box, text)  the same for a box that shows a text, such as a result
//   joinedWord(text)        whether the text has a word of thousands of letters that change their form next to each other. Both functions
//                           above then turn wrapping off
//
// The style is unicode-bidi: plaintext. dir="auto" does the same, but Chromium then takes half a minute to show 60,000 lines.
// With the style, one line of a million characters takes seconds for every key, so only a text that needs it has it.
const LONGEST_LINE = 100000;
// Letters from the right, and the mark for this direction. The last four begin the pairs of U+10800 to U+10FFF and U+1E800 to U+1EFFF.
const fromRight = /[\u0590-\u08ff\u200f\ufb1d-\ufdff\ufe70-\ufefc\ud802\ud803\ud83a\ud83b]/;

export function ownDirection(text) {
  if (!fromRight.test(text)) return false;
  for (let from = 0, end; from < text.length; from = end + 1) {
    end = text.indexOf('\n', from);
    if (end < 0) end = text.length;
    if (end - from > LONGEST_LINE) return false;
  }
  return true;
}
export const showDirection = (box, text) => { box.style.unicodeBidi = ownDirection(text) ? 'plaintext' : ''; box.style.whiteSpace = joinedWord(text) ? 'pre' : ''; };
export function setDirection(control) {
  if (!control.hasAttribute('data-direction')) return;
  const style = ownDirection(control.value) ? 'plaintext' : '';
  if (control.style.unicodeBidi !== style) control.style.unicodeBidi = style;
  if (control.localName !== 'textarea') return;
  const held = joinedWord(control.value);
  if (held) { control.wrap = 'off'; control.dataset.unwrapped = ''; } else if (control.dataset.unwrapped !== undefined) { control.removeAttribute('wrap'); delete control.dataset.unwrapped; }
}

// In Arabic, Hindi, Thai and other scripts the form of a letter depends on the ones beside it. So for every line that ends within a word
// Chromium shapes the rest of the word again: 10 seconds for 16,000 letters, four times as long for twice as many. Without wrapping
// it takes some milliseconds.
const LONG_WORD = 5000;
const joining = /[\u0600-\u109f\u1780-\u18af\ua800-\ua8ff\uaa00-\uaaff\ufb50-\ufdff\ufe70-\ufefc]/;
// The next word of at least `size` characters from `from` on, as [start, end], or null. It looks only at a few characters of other words.
export function nextLongWord(text, size, from = 0, to = text.length) {
  for (let at = from; to - at >= size;) {
    let space = at + size - 1;
    while (space >= at && !isSpace(text.charCodeAt(space))) space--;
    if (space >= at) { at = space + 1; continue; }
    let end = at + size;
    while (end < to && !isSpace(text.charCodeAt(end))) end++;
    return [at, end];
  }
  return null;
}
const isSpace = code => code === 32 || code > 8 && code < 14 || code > 127 && /\s/.test(String.fromCharCode(code));
export function joinedWord(text) {
  if (text.length < LONG_WORD || !joining.test(text)) return false;
  for (let word = nextLongWord(text, LONG_WORD); word; word = nextLongWord(text, LONG_WORD, word[1])) if (joining.test(text.slice(...word))) return true;
  return false;
}
