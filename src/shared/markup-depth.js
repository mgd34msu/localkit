// Finds HTML, SVG and CSS that no browser reads in a reasonable time. No page access.
//
//   checkMarkup(markup)   throws an error for the reader when thousands of elements have no end tag, or its styles are nested too deeply
//   checkCSS(css)         the same for a stylesheet
//
// An element without an end tag holds all that follows. Chromium looks through 512 levels for every further one: 100 KB of <b><i> take
// it a second and 400 KB sixteen. CSS with 8,000 open brackets ends the tab.
const MOST_OPEN = 20000, MOST_STYLES = 2000, DEEPEST = 1000;
// Elements that never hold others, and those that the next one ends.
const NO_END = new Set(('area base br col embed frame hr image img input keygen link meta param source track wbr '
  + 'body caption colgroup dd dt head html li optgroup option p rp rt tbody td tfoot th thead tr').split(' '));
// What stands in these is text.
const TEXT = new Set('script style textarea title xmp iframe noembed noframes'.split(' '));
// Every paragraph repeats those that were not ended before it, unless they are alike.
const REPEATED = new Set('b big code em font i nobr s small strike strong tt u'.split(' '));

const lineAt = (text, at) => { let line = 1; for (let i = text.indexOf('\n'); i >= 0 && i < at; i = text.indexOf('\n', i + 1)) line++; return line; };

export function checkCSS(css, before = 0, whole = css) {
  if (css.length < DEEPEST) return;
  const open = [];
  for (const { 0: sign, index } of css.matchAll(/\/\*[^]*?(?:\*\/|$)|url\(\s*[^\s"')][^)]*(?:\)|$)|"(?:\\[^]|[^"\\\n])*|'(?:\\[^]|[^'\\\n])*|\\[^]|[{}()[\]]/g)) {
    if (sign === '{' || sign === '(' || sign === '[') open.push(index);
    else if (sign === '}' || sign === ')' || sign === ']') open.pop();
    if (open.length > DEEPEST) {
      const [from] = open;
      throw new Error(`More than ${DEEPEST.toLocaleString('en')} brackets stand inside each other in this CSS. The first is ${css[from]} in line ${lineAt(whole, before + from).toLocaleString('en')}. Is its end missing?`);
    }
  }
}

export function checkMarkup(markup, { lines = true } = {}) {
  const text = String(markup);
  if (text.length < DEEPEST) return;
  const open = new Map(), tag = /<!--[^]*?(?:-->|$)|<(\/?)([a-z][^\s/>]*)/gi;
  let drawing = 0, end = -1;
  for (let match; (match = tag.exec(text));) {
    if (!match[2]) continue;
    const name = match[2].toLowerCase(), closes = match[1] === '/', starts = open.get(name);
    if (closes) { if ((name === 'svg' || name === 'math') && drawing) drawing--; starts?.pop(); continue; }
    if (end < tag.lastIndex) { end = text.indexOf('>', tag.lastIndex); if (end < 0) end = text.length; }
    const isClosed = text[end - 1] === '/';
    // Only in drawings and formulas does a slash end the element.
    if (isClosed && (drawing || name === 'svg' || name === 'math')) continue;
    if (TEXT.has(name)) {
      const closing = new RegExp(`</${name}(?=[\\s/>]|$)`, 'gi');
      closing.lastIndex = end;
      const last = closing.exec(text)?.index ?? text.length;
      if (name === 'style') checkCSS(text.slice(end + 1, last), end + 1, text);
      tag.lastIndex = last;
      continue;
    }
    if (name === 'svg' || name === 'math') drawing++;
    if (NO_END.has(name) && !drawing) continue;
    if (starts) starts.push(match.index); else open.set(name, [match.index]);
  }
  const left = [...open].filter(([, starts]) => starts.length).sort((a, b) => b[1].length - a[1].length), count = left.reduce((sum, [, starts]) => sum + starts.length, 0);
  const different = () => new Set(left.flatMap(([name, starts]) => REPEATED.has(name) ? starts.map(at => text.slice(at, text.indexOf('>', at) + 1 || undefined)) : [])).size;
  if (count <= MOST_OPEN && (count <= MOST_STYLES || different() <= MOST_STYLES)) return;
  const [[name, [first]]] = left;
  throw new Error(`${count.toLocaleString('en')} elements in this text have no end tag, such as <${name.slice(0, 40)}>${lines ? ` in line ${lineAt(text, first).toLocaleString('en')}` : ''}. Add the end tags and try again.`);
}
