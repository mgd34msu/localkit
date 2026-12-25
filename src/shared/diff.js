// Line by line comparison of typed or extracted text. A missing line break after the last line is not a change:
// without this, the last line of the shorter text shows as removed and added again.
// In text from Windows, the other side ends the same line with "\r\n".
function ended(value, other) {
  if (!value || value.endsWith('\n')) return value;
  const last = '\n' + value.slice(value.lastIndexOf('\n') + 1);
  return value + (('\n' + other).includes(last + '\r\n') ? '\r\n' : '\n');
}
// `options` go to diffLines(). With a `timeout` in milliseconds the result is undefined when the time was not enough.
export async function diffTextLines(before, after, options = {}) {
  const { diffLines } = await import('diff');
  const parts = diffLines(ended(before, after), ended(after, before), options);
  if (!parts) return parts;
  // The line break that was added here does not belong to the end of the result.
  const last = parts.at(-1);
  if (last && !(last.removed ? before : after).endsWith('\n')) last.value = last.value.replace(/\r?\n$/, '');
  return parts;
}
