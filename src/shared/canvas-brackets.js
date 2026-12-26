// Brackets in lines with Hebrew or Arabic letters on a canvas in Safari. It places each of them without looking for its partner,
// although it does so everywhere else on the page: "שלום (world) 12" got two brackets of the same side. This is rule N0 of
// the Unicode Bidirectional Algorithm, https://www.unicode.org/reports/tr9/#N0. Here it is done before, and invisible marks beside
// the brackets tell Safari the result.
const PAIRS = { '(': ')', '[': ']', '{': '}' }, MARKS = { L: '\u200e', R: '\u200f' };
const RIGHT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u; // Hebrew, Arabic and other scripts that begin there
const PRICE = /[#$%\u00a2-\u00a5\u00b0\u20a0-\u20cf\u2030\u066a]/; // Signs that belong to the number beside them

/** The line with marks. `right`: the line begins at the right side. */
export function withBracketMarks(text, right) {
  if (!/[()[\]{}]/.test(text) || !right && !RIGHT.test(text)) return text;
  const signs = [...text], base = right ? 'R' : 'L', kinds = [], before = [], open = [], pairs = [];
  let last = base;
  signs.forEach((sign, i) => {
    before[i] = last;
    // A number goes with the letters before it.
    if (/[\u200e\u200f\u061c]|\p{L}/u.test(sign)) kinds[i] = last = sign !== '\u200e' && /[\u200f\u061c]/.test(sign) || RIGHT.test(sign) ? 'R' : 'L';
    else if (/\p{Nd}/u.test(sign)) kinds[i] = /[\u0660-\u0669]/.test(sign) ? 'R' : last;
    if (PAIRS[sign]) open.push(i);
    else if (/[)\]}]/.test(sign)) {
      const at = open.findLastIndex(start => PAIRS[signs[start]] === sign);
      if (at >= 0) { pairs.push([open[at], i]); open.length = at; }
    }
  });
  const known = [];
  for (const [start, end] of pairs.sort((one, other) => one[0] - other[0])) {
    const inside = new Set(kinds.slice(start + 1, end)), other = base === 'R' ? 'L' : 'R';
    if (!inside.has(base) && !inside.has(other)) continue;
    const ahead = kinds.slice(0, start).findLast(Boolean) || base;
    known[start] = known[end] = kinds[start] = kinds[end] = !inside.has(base) && ahead === other ? other : base;
  }
  // A mark counts for the numbers behind it too, so they get one that says what was before.
  let now = '', made = '';
  signs.forEach((sign, i) => {
    if (known[i]) { now = known[i]; made += MARKS[now] + sign + MARKS[now]; return; }
    if (now && /\p{L}|[\u200e\u200f\u061c]/u.test(sign)) now = '';
    else if (now && (/\p{Nd}/u.test(sign) || PRICE.test(sign) && numberFollows(signs, i))) { if (now !== before[i]) made += MARKS[before[i]]; now = ''; }
    made += sign;
  });
  return made;
}
function numberFollows(signs, i) {
  while (PRICE.test(signs[i] || '')) i++;
  return /\p{Nd}/u.test(signs[i] || '');
}

const context = globalThis.CanvasRenderingContext2D?.prototype;
if (context && 'GestureEvent' in globalThis) for (const name of ['fillText', 'strokeText', 'measureText']) {
  const draw = context[name];
  context[name] = function (text, ...rest) { return draw.call(this, withBracketMarks(String(text), this.direction === 'rtl'), ...rest); };
}
