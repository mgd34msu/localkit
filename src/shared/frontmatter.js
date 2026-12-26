// The settings block (YAML between two lines of ---) that a Markdown document can start with. No page access.
// A line of ... can take the place of the second ---, as in YAML itself.

//   splitFrontmatter(source)   [YAML data, text after the block]. Of a long block that long-work.js reads apart, the data hold only the title
//   frontmatterNote(source)    what to tell the reader when a block with mistakes was left out, else ''
// Both take the context of the run as well, whose signal ends the reading of a long block.
//
// A document that merely starts with a horizontal rule has no frontmatter:
// settings follow the first --- directly, so an empty line there makes it a rule.
// A block with mistakes in its YAML still counts if it looks like settings: comments aside, a key on the first line and after
// every blank line, and more lines with a key than lines of plain text. "Note: we meet on Friday" and a sentence below it
// are text, and stay.
import { loadProblem } from './loading.js';
import { longWords, shortenLong } from './long-words.js';
import { longWork } from './long-work.js';

const key = /^(?:[\p{L}\p{N}_][\p{L}\p{N}_.:/-]*|"[^"\n]*"|'[^'\n]*')[\t ]*:(?:\s|$)/u;
// The line of the document in which a mistake is. For a quotation mark or bracket that nothing closes, the reader names a line
// further down, or the end. Then it is the line of the last setting in front of which everything can be read.
async function lineOf(mistake, block, parseYAML) {
  const line = mistake.linePos?.[0].line ?? 0, isOpen = /^(?:Missing closing |Flow (?:sequence|map) )/.test(mistake.message);
  if (line && !isOpen) return line + 1;
  const rows = block.split('\n'), starts = rows.flatMap((row, i) => key.test(row) && (!line || i < line) ? [i] : []);
  const reads = async at => { try { await parseYAML(rows.slice(0, at).join('\n')); return true; } catch (error) { if (loadProblem(error)) throw error; return false; } };
  if (block.length < 20000) {
    for (const at of starts.slice(-100).reverse()) if (await reads(at)) return at + 2;
    return 0;
  }
  // Reading a long block a hundred times would take minutes. What stands behind an open quotation mark or bracket cannot be read either,
  // so half of the settings are ruled out each time.
  let from = 0, to = starts.length;
  while (from < to) { const middle = (from + to) >> 1; if (await reads(starts[middle])) from = middle + 1; else to = middle; }
  return from ? starts[from - 1] + 2 : 0;
}
// What the block says: { data }, { data: {}, mistaken: true, line }, or nothing when it is none of settings.
export async function readSettings(block) {
  const { parseYAML } = await import('./numbers.js');
  let data = null, mistake;
  // A picture as a data: address among the settings would take the reader seconds. Longer texts can hold signs that mean
  // something else in quotes, such as \" and '', and a word without other letters than a to f can be a number.
  const short = shortenLong(block, text => longWords(text).filter(([from, to]) => /[g-z/+%]/i.test(text.slice(from, to))));
  try { data = short.restore(await parseYAML(short.text)); } catch (error) { if (loadProblem(error)) throw error; mistake = error; } // For example a value like *this*, which YAML reads as a reference.
  if (mistake) {
    const rows = block.replace(/^[\t ]*#.*(?:\n|$)/gm, '').replace(/^(?:[\t ]*\r?\n)+/, '').trimEnd();
    const settings = key.test(rows) && rows.split(/\n(?:[\t ]*\r?\n)+/).every(part => key.test(part) || /^[\t ]/.test(part));
    const lines = rows.split(/\r?\n/), keys = lines.filter(line => key.test(line)).length;
    // Lines of a list, of a longer value or with the end of one belong to a key.
    const plain = lines.filter(line => line.trim() && !key.test(line) && !/^(?:[\t \]}]|-(?:\s|$))/.test(line)).length;
    return settings && plain < keys ? { data: {}, mistaken: true, line: await lineOf(mistake, block, parseYAML) } : null;
  }
  return data && typeof data === 'object' && !Array.isArray(data) ? { data } : null;
}

async function read(source, context) {
  const start = source.match(/^\uFEFF?---[\t ]*\r?\n(?![\t ]*\r?\n)/)?.[0].length;
  const rule = /^(?:---|\.\.\.)[\t ]*(?:\r?\n|$)/gm;
  rule.lastIndex = start ?? 0;
  const end = start && rule.exec(source);
  const text = { data: null, body: source };
  if (!end) return text;
  const block = source.slice(start, end.index), body = source.slice(rule.lastIndex);
  if (!block.trim()) return { data: {}, body };
  const settings = await longWork('settings', [block], context);
  return settings ? { ...settings, body } : text;
}
export async function splitFrontmatter(source, context) {
  const { data, body } = await read(source, context);
  return [data, body];
}
export async function frontmatterNote(source, context) {
  const { mistaken, line } = await read(source, context);
  return mistaken ? `The settings at the start of the text have a mistake${line ? ' on line ' + line : ''}. They were left out and not used. Correct the mistake, or put an empty line below the first --- to keep them as text.` : '';
}
