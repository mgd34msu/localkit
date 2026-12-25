// The settings block (YAML between two lines of ---) that a Markdown document can start with. No page access.
// A line of ... can take the place of the second ---, as in YAML itself.

//   splitFrontmatter(source)   [YAML data, text after the block]
//   frontmatterNote(source)    what to tell the reader when a block with mistakes was left out, else ''
//
// A document that merely starts with a horizontal rule has no frontmatter:
// settings follow the first --- directly, so an empty line there makes it a rule.
// A block with mistakes in its YAML still counts if it looks like settings: comments aside, a key on the first line and after
// every blank line, and more lines with a key than lines of plain text. "Note: we meet on Friday" and a sentence below it
// are text, and stay.
import { loadProblem } from './loading.js';

async function read(source) {
  const start = source.match(/^\uFEFF?---[\t ]*\r?\n(?![\t ]*\r?\n)/)?.[0].length;
  const rule = /^(?:---|\.\.\.)[\t ]*(?:\r?\n|$)/gm;
  rule.lastIndex = start ?? 0;
  const end = start && rule.exec(source);
  const text = { data: null, body: source };
  if (!end) return text;
  const block = source.slice(start, end.index), body = source.slice(rule.lastIndex);
  if (!block.trim()) return { data: {}, body };
  const { parseYAML } = await import('./numbers.js');
  let data = null, mistake;
  try { data = await parseYAML(block); } catch (error) { if (loadProblem(error)) throw error; mistake = error; } // For example a value like *this*, which YAML reads as a reference.
  if (mistake) {
    const key = /^(?:[\p{L}\p{N}_][\p{L}\p{N}_.:/-]*|"[^"\n]*"|'[^'\n]*')[\t ]*:(?:\s|$)/u;
    const rows = block.replace(/^[\t ]*#.*(?:\n|$)/gm, '').replace(/^(?:[\t ]*\r?\n)+/, '').trimEnd();
    const settings = key.test(rows) && rows.split(/\n(?:[\t ]*\r?\n)+/).every(part => key.test(part) || /^[\t ]/.test(part));
    const lines = rows.split(/\r?\n/), keys = lines.filter(line => key.test(line)).length;
    // Lines of a list, of a longer value or with the end of one belong to a key.
    const plain = lines.filter(line => line.trim() && !key.test(line) && !/^(?:[\t \]}]|-(?:\s|$))/.test(line)).length;
    return settings && plain < keys ? { data: {}, body, line: (mistake.linePos?.[0].line ?? 0) + 1 } : text;
  }
  return data && typeof data === 'object' && !Array.isArray(data) ? { data, body } : text;
}
export async function splitFrontmatter(source) {
  const { data, body } = await read(source);
  return [data, body];
}
export async function frontmatterNote(source) {
  const { line } = await read(source);
  return line ? `The settings at the start, between the two lines of ---, have a mistake${line > 1 ? ' on line ' + line : ''}. They were left out and not used. Correct the mistake, or put an empty line below the first --- to keep them as text.` : '';
}
