// Joins the changes that two tabs have made to the same text.

function change(from, to) {
  const most = Math.min(from.length, to.length);
  let start = 0, end = 0;
  while (start < most && from[start] === to[start]) start++;
  if (start && /[\ud800-\udbff]/.test(from[start - 1])) start--; // not between the two halves of an emoji
  while (end < most - start && from[from.length - 1 - end] === to[to.length - 1 - end]) end++;
  if (end && /[\udc00-\udfff]/.test(from[from.length - end])) end--;
  return { start, end: from.length - end, text: to.slice(start, to.length - end) };
}

// `before` is the text that both began with. Where both have changed the same place, the text of both is kept, `theirs`
// first. Returns the joined text.
export function mergeText(before, theirs, mine) {
  if (theirs === before || theirs === mine) return mine;
  if (mine === before) return theirs;
  const a = change(before, theirs), b = change(before, mine);
  const apart = (first, second) => first.end < second.start || (first.end === second.start && first.start < second.end);
  if (apart(a, b)) return before.slice(0, a.start) + a.text + before.slice(a.end, b.start) + b.text + before.slice(b.end);
  if (apart(b, a)) return before.slice(0, b.start) + b.text + before.slice(b.end, a.start) + a.text + before.slice(a.end);
  const start = Math.min(a.start, b.start), end = Math.max(a.end, b.end);
  const whole = part => before.slice(start, part.start) + part.text + before.slice(part.end, end);
  const first = whole(a), second = whole(b);
  return before.slice(0, start) + first + (/\s$|^$/.test(first) || /^\s|^$/.test(second) ? '' : '\n') + second + before.slice(end);
}
