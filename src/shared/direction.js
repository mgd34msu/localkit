// On which side the lines of a text begin. Hebrew and Arabic run from the right.
//
//   ownDirection(text)      whether each line of the text has to begin on the side where its first letter belongs
//   setDirection(control)   gives a text field with the attribute data-direction this style, or takes it away. main.js calls it
//                           for everything that is typed. Call it after the page has put a text into such a field.
//   showDirection(box, text)  the same for a box that shows a text, such as a result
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
export const showDirection = (box, text) => { box.style.unicodeBidi = ownDirection(text) ? 'plaintext' : ''; };
export function setDirection(control) {
  if (!control.hasAttribute('data-direction')) return;
  const style = ownDirection(control.value) ? 'plaintext' : '';
  if (control.style.unicodeBidi !== style) control.style.unicodeBidi = style;
}
