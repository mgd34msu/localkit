// What the library marked makes of a Markdown text: HTML, or the tokens of its lexer. For some texts, such as a hundred thousand
// stars or exclamation marks, it takes minutes. So the page calls these functions through longWork() in long-work.js.
// No page access.
import { Lexer, marked } from 'marked';
import { markdownLinks as linksOf } from './extract-mail.js';
import { readSettings } from './frontmatter.js';
import { lexMarkdown } from './long-words.js';

// The library ends with "Maximum call stack size exceeded" or the like, in words that differ from browser to browser.
function readable(text, read) {
  try { return read(); } catch {
    let line = 0, most = 1;
    text.split('\n').forEach((row, i) => {
      const signs = /^(?:[ \t]*(?:[>*+-]|\d{1,9}[.)]))+/.exec(row.slice(0, 100000))?.[0].replace(/[ \t\d]/g, '').length ?? 0;
      const share = Math.max(row.length / 100000, signs / 100);
      if (share > most) { most = share; line = i + 1; }
    });
    throw Object.assign(new Error(`This Markdown could not be read. ${line ? `Line ${line} holds` : 'It holds'} a link, list or quote that is too long or nested too deeply.`), { tooDeep: true });
  }
}
export const markdownTokens = (text, links) => readable(text, () => lexMarkdown(Lexer, text, links));
export const markdownHTML = text => readable(text, () => marked.parser(lexMarkdown(Lexer, text)));
export const markdownLinks = text => readable(text, () => linksOf(text));
// The parts that begin with a "# " heading, and what stands before the first one.
export function markdownChapters(text) {
  const parts = [];
  for (const token of markdownTokens(text)) {
    if (!parts.length || token.type === 'heading' && token.depth === 1) parts.push('');
    parts[parts.length - 1] += token.raw;
  }
  return parts.filter(part => part.trim());
}
// For frontmatter.js. Data of YAML can hold what no message to a worker can, and of a long block only the title is used.
export async function settings(block) {
  const found = await readSettings(block);
  if (found && 'WorkerGlobalScope' in globalThis) found.data = typeof found.data.title === 'string' ? { title: found.data.title } : {};
  return found;
}
export const markdownDocx = async text => (await import('./docx.js')).markdownToDocx(text);
// Several parts of one document. The "[name]: address" lines of each count for all of them.
export function markdownParts(parts) {
  let links = {};
  for (const part of parts) links = { ...markdownTokens(part, links).links };
  return parts.map(part => readable(part, () => marked.parser(lexMarkdown(Lexer, part, links))));
}
