// The settings block (YAML between two lines of ---) that a Markdown document can start with. No page access.

// Returns [YAML data, text after the block]. A document that merely starts with a horizontal rule has no frontmatter:
// settings follow the first --- directly, so an empty line there makes it a rule.
// A block with mistakes in its YAML still counts if it looks like settings: comments aside, a key on the first line and after every blank line.
export async function splitFrontmatter(source) {
  const start = source.match(/^\uFEFF?---[\t ]*\r?\n(?![\t ]*\r?\n)/)?.[0].length;
  const rule = /^---[\t ]*(?:\r?\n|$)/gm;
  rule.lastIndex = start ?? 0;
  const end = start && rule.exec(source);
  if (!end) return [null, source];
  const block = source.slice(start, end.index), body = source.slice(rule.lastIndex);
  if (!block.trim()) return [{}, body];
  const { parseYAML } = await import('./numbers.js');
  let data = null, broken = false;
  try { data = await parseYAML(block); } catch { broken = true; } // For example a value like *this*, which YAML reads as a reference.
  if (broken) {
    const key = /^(?:[\p{L}\p{N}_][\p{L}\p{N}_.:/-]*|"[^"\n]*"|'[^'\n]*')[\t ]*:(?:\s|$)/u;
    const rows = block.replace(/^[\t ]*#.*(?:\n|$)/gm, '').replace(/^(?:[\t ]*\r?\n)+/, '').trimEnd();
    const settings = key.test(rows) && rows.split(/\n(?:[\t ]*\r?\n)+/).every(part => key.test(part) || /^[\t ]/.test(part));
    return settings ? [{}, body] : [null, source];
  }
  return data && typeof data === 'object' && !Array.isArray(data) ? [data, body] : [null, source];
}
