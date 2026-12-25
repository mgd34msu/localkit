// Line by line comparison of typed or extracted text. A missing line break after the last line is not a change:
// without this, the last line of the shorter text shows as removed and added again.
// In text from Windows, the other side ends the same line with "\r\n".
const cut = line => line.replace(/\r?\n$/, '');
const sameLine = (one, two) => one === two || one.endsWith('\n') !== two.endsWith('\n') && cut(one) === cut(two);
// `options` go to diffLines(). With a `timeout` in milliseconds the result is undefined when the time was not enough.
export async function diffTextLines(before, after, options = {}) {
  const { diffLines } = await import('diff');
  const parts = diffLines(before, after, { ...options, comparator: sameLine });
  // The last line of one text can have parts of the other behind it.
  for (const part of parts?.slice(0, -1) ?? []) {
    if (part.value.endsWith('\n')) continue;
    const last = '\n' + part.value.slice(part.value.lastIndexOf('\n') + 1);
    part.value += `\n${before}\n${after}`.includes(last + '\r\n') ? '\r\n' : '\n';
  }
  return parts;
}
