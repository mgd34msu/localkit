// Turns the drawings of Mermaid and Graphviz into clean SVG files and PNG pictures.
import { canvasWorks, imageBlob } from './canvas.js';
import { withShadows } from './ready-image.js';

const SVG = 'http://www.w3.org/2000/svg', XLINK = 'http://www.w3.org/1999/xlink';
// Mermaid drops every ">" from the labels of a flowchart, so that "a > b" and "a >= b" say something else. These are the
// places of the signs in `text`, without those of tags and arrows. A label stands in brackets, between two bars, in
// quotation marks or inside of an arrow, as in A -- text --> B.
const flowchart = /^(?:---[ \t]*\r?\n[\s\S]*?\n---[ \t]*\r?\n)?(?:[ \t]*(?:%%\{[\s\S]*?\}%%[ \t]*|%%(?!\{)[^\n]*)?\r?\n)*[ \t]*(?:flowchart|graph)\b/i;
const labelEnds = { '[': '\\]', '(': '\\)', '{': '\\}', '|': '\\|', '>': '\\]', '"': '"', '--': '--+[-xo>]', '==': '==+[=xo>]', '-.': '-?\\.+-[xo>]?' };
function signsInLabels(text) {
  const lead = text.length - text.trimStart().length, begin = flowchart.exec(text.slice(lead)), places = [], ends = {};
  if (!begin) return places;
  // Lines with styles and addresses, whole arrows, or the beginning of a label.
  const token = /(?<=\n)[ \t]*(?:(?:click|style|classDef|linkStyle|class)[ \t]|%%)[^\n]*|--+[-xo>]|==+[=xo>]|(?:-|(?<!\.))\.+-[xo>]?|--|==|-\.|["[({|>]/g;
  token.lastIndex = lead + begin[0].length;
  for (let found; (found = token.exec(text));) {
    const from = token.lastIndex, kind = found[0], end = labelEnds[kind];
    // Without an end behind one label there is none behind the next one either.
    if (!end || ends[kind] === null) continue;
    const closer = ends[kind] ||= new RegExp(kind === '"' ? end : `"[^"]*"|${end}`, 'g');
    closer.lastIndex = from;
    let last = closer.exec(text);
    while (last && kind !== '"' && last[0][0] === '"') last = closer.exec(text);
    if (!last) { ends[kind] = null; continue; }
    for (const { 0: sign, index } of text.slice(from, last.index).matchAll(/<\/?[a-z][\w-]*(?:\s[^<>]*)?\/?>|>/gi)) if (sign === '>') places.push(from + index);
    token.lastIndex = last.index + last[0].length;
  }
  return places;
}
// Mermaid takes "<" before a letter for a tag, so that List<S> loses its <S> or strikes through what follows. In the source
// for it, letters that look alike stand for every "<" that begins no tag and for the ">" that belongs to it. <br>, a closed
// tag such as <b>…</b> and <<interface>> stay. Returns { source, restore } with restore(text) for what comes back.
export function plainBrackets(source) {
  const [less, more] = [['\u1438', '\u1433'], ['\ue03c', '\ue03e']].find(signs => !signs.some(sign => source.includes(sign))) || ['\ue13c', '\ue13e'];
  const open = new Map(), marks = [];
  for (const found of source.matchAll(/(?:(?<=^|\s)<<[^<>\n]*|<<(?:fork|join|choice))>>|<(\/?)([a-z][\w-]*)(\s[^<>]*)?\/?>|<(?=[a-z/!?])/gim)) {
    const name = found[2]?.toLowerCase(), closes = found[1];
    if (found[0].startsWith('<<') || !closes && /^(?:br|hr|wbr|img)$/.test(name)) continue;
    if (!open.has(name)) open.set(name, []);
    if (closes && open.get(name).length) { marks[open.get(name).pop()] = -1; continue; }
    if (name && !closes) open.get(name).push(marks.length);
    marks.push(found.index);
  }
  const chars = source.split('');
  for (const at of marks) if (at >= 0) chars[at] = less;
  // Names, commas, bars and [] can stand between the two, but no part of an arrow and no end of a label.
  let inside = 0;
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] === less) inside++;
    else if (inside && chars[i] === '>') { chars[i] = more; inside--; }
    else if (inside && !/[\p{L}\p{M}\p{N}_ ,.?:|$*']/u.test(chars[i]) && !(chars[i] === '[' && chars[i + 1] === ']') && !(chars[i] === ']' && chars[i - 1] === '[')) inside = 0;
  }
  for (const at of signsInLabels(chars.join(''))) chars[at] = more;
  return { source: chars.join(''), restore: text => text.replaceAll(less, '<').replaceAll(more, '>') };
}
// Mermaid takes a time that grows with the square of their number to read empty lines, lines of spaces and long runs of
// spaces. More than this many of them are left out before it reads the text.
const MANY = 200;
// Whether the text behind a quotation mark can go on over several lines, by what stands in front of the mark.
const opensText = /(?:[[({|]|--|==|-\.|(?:^|\s)(?:state|note(?:\s+for\s+\S+)?))[ \t]*$/i;
const arrow = /--+[-xo>]|==+[=xo>]|-?\.+-[xo>]?|--|==|-\./y, arrowEnd = /--+[-xo>]|==+[=xo>]|-?\.+-[xo>]?/y;
// The lines that start inside of a text, where empty lines and spaces count: a text in quotation marks or, in a flowchart,
// in brackets, between bars or inside of an arrow, and a note of a state diagram.
function linesInText(lines) {
  const inside = new Set(), head = lines.find(line => line.trim() && !line.trim().startsWith('%%'))?.trim() || '';
  const flowchart = /^(?:flowchart|graph|swimlane)/i.test(head), anyQuote = /^(?:C4|sankey)/i.test(head);
  // Behind the last line with a quotation mark, no open one can end.
  const lastQuote = lines.findLastIndex(line => line.includes('"'));
  // `quote` is '"' or, for Markdown between backticks, '`'. `end` closes the label of an arrow.
  let quote = '', end = null, depth = 0, note = false;
  lines.forEach((line, i) => {
    // Markdown shows no empty lines, so there they do not count.
    if (quote === '`') { /* not inside */ }
    else if (quote || end || depth || note) inside.add(i);
    else if (/^\s*%%(?!\{)/.test(line)) return;
    if (note) { note = !/^\s*end\s+note\b/i.test(line); return; }
    note = !quote && /^\s*note\s+(?:left|right)\s+of\s[^:]*$/i.test(line);
    // A description for screen readers shows no empty lines either.
    if (/^\s*accDescr\s*\{/.test(line)) return;
    for (let at = 0; at < line.length; at++) {
      const char = line[at];
      if (quote) { if (char === '"') quote = ''; continue; }
      if (char === '"') {
        const closing = line.indexOf('"', at + 1);
        if (closing >= 0) at = closing;
        else if (i < lastQuote && (line[at + 1] === '`' || anyQuote || depth || opensText.test(line.slice(Math.max(0, at - 40), at)))) quote = line[at + 1] === '`' ? '`' : '"';
      } else if (!flowchart) continue;
      else if (end) { end.lastIndex = at; if (end.test(line)) { at = end.lastIndex - 1; end = null; } }
      else if ('[({'.includes(char) || char === '>' && !depth && /[\p{L}\p{N}_]/u.test(line[at - 1] || '')) depth++;
      else if ('])}'.includes(char)) depth = Math.max(0, depth - 1);
      else if (char === '|' && !depth) end = /[-=.>ox][ \t]*$/.test(line.slice(Math.max(0, at - 40), at)) ? /\|/y : null;
      else if (!depth && '-=.'.includes(line[at + 1] || ' ') && '-='.includes(char)) {
        // A whole arrow, or the start of one with its label inside, as in A -- text --> B.
        arrow.lastIndex = at;
        const [found] = arrow.exec(line) || [''];
        if (found) { at += found.length - 1; if (/^(?:--|==|-\.)$/.test(found)) end = arrowEnd; }
      }
    }
  });
  return inside;
}
// The text for Mermaid: without the lines that it leaves out itself, comments and empty lines at the start, and without
// surplus empty lines and spaces. Returns { source, restore(error) }. restore() gives the message with the numbers that
// the lines have in `text`.
export function leanDiagram(text) {
  const all = text.replace(/\r\n?/g, '\n').split('\n');
  // Settings in YAML between two lines of --- stay as they are.
  let start = 0;
  const first = all.findIndex(line => line.trim());
  if (all[first]?.trim() === '---') start = all.findIndex((line, i) => i > first && line.trim() === '---') + 1;
  const body = all.slice(start), inText = linesInText(body);
  const blank = body.reduce((count, line, i) => count + !(inText.has(i) || line.trim()), 0), thin = blank > MANY;
  const kept = [], numbers = [];
  body.forEach((line, i) => {
    if (!inText.has(i)) {
      // A line of comment, which Mermaid takes out before it reads and counts.
      if (/^\s*%%(?!\{)./.test(line)) return;
      if (!line.trim() && (thin || !kept.length)) return;
      // Runs of spaces inside of a line and at its end. Spaces at its start can say where the line belongs.
      line = line.replace(/(?<=\S)[ \t]{200,}(?=\S)/g, ' ');
      // A line of spaces alone is a mistake in some diagrams, where an empty line is not.
      if (!line.trim() || thin || line.length - line.trimEnd().length >= MANY) line = line.trimEnd();
    }
    kept.push(line);
    numbers.push(start + i + 1);
  });
  // Mermaid counts from the first line that holds more than settings for it.
  const source = kept.join('\n'), lead = source.match(/^\s*(?:%%\{[\s\S]*?\}%%\s*)*/)[0].split('\n').length - 1;
  const settings = source && start ? all.slice(0, start).join('\n') + '\n' : all.slice(0, start).join('\n');
  const number = (found, skipped) => numbers[Number(found) - 1 + skipped] ?? Number(found) + (numbers[0] ?? 1) - 1 + skipped;
  const restore = error => {
    const message = String(error.message);
    // A mistake in the settings of a shape shows its lines, and counts those of the settings at the start.
    if (error.hash && /\(\d+:\d+\)\n\n/.test(message)) {
      return message.replace(/\((\d+):(\d+)\)|^( *)(\d+)( \| )/gm, (found, line, column, space, shown, rest) =>
        line ? `(${number(line - start, lead)}:${column})` : space + number(shown - start, lead) + rest);
    }
    return message.replace(/\b([Ll]ine )(\d+)/g, (found, word, line) => word + number(line, lead));
  };
  return { source: settings + source, restore };
}
const looks = { b: ['font-weight', 'bold'], strong: ['font-weight', 'bold'], i: ['font-style', 'italic'], em: ['font-style', 'italic'], u: ['text-decoration', 'underline'], s: ['text-decoration', 'line-through'] };
const tag = /<(\/?)(b|strong|i|em|u|s|small|big|sub|sup|span|font|code|center)(?![\w-])[^<>]*>(?:(?<=\s<[^<>]*>)\s)?/gi;
// The tags of a text that belong together.
function tagPairs(text) {
  const open = [], paired = new Set();
  for (const found of text.matchAll(tag)) {
    const name = found[2].toLowerCase();
    if (!found[1]) { open.push([name, found]); continue; }
    const last = open.findLastIndex(([other]) => other === name);
    if (last >= 0) { paired.add(open.splice(last, 1)[0][1]); paired.add(found); }
  }
  return [...paired].sort((a, b) => a.index - b.index);
}
// Mermaid shows <b> in a label as it is when labels are SVG text. Here the tag goes and the words behind it get the look.
function applyTags(label) {
  const walker = document.createTreeWalker(label, 4), nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  const whole = nodes.map(node => node.data).join(''), found = tagPairs(whole);
  if (!found.length) return;
  const open = [];
  let at = 0;
  for (const node of nodes) {
    const end = at + node.data.length, parts = [];
    for (let from = at; from < end;) {
      const next = found[0], stop = Math.min(end, next && next.index <= from ? next.index + next[0].length : next?.index ?? end);
      if (!next || next.index > from) parts.push([whole.slice(from, stop), [...open]]);
      else if (stop === next.index + next[0].length) {
        found.shift();
        const name = next[2].toLowerCase(), last = open.lastIndexOf(name);
        if (!next[1]) open.push(name); else if (last >= 0) open.splice(last, 1);
      }
      from = stop;
    }
    at = end;
    node.replaceWith(...parts.map(([text, names]) => {
      const styles = names.filter(name => looks[name]).map(name => looks[name]);
      if (!styles.length) return document.createTextNode(text);
      const part = document.createElementNS(SVG, 'tspan');
      part.textContent = text;
      for (const [name, value] of styles) part.style.setProperty(name, value);
      return part;
    }));
  }
  // A line that held nothing but a tag. Every line has its own position, so the others stay where they are.
  for (const part of [...label.querySelectorAll('tspan')].reverse()) if (!part.textContent && !part.children.length) part.remove();
}
/** Corrects what Mermaid gets wrong when its labels are SVG text. `ink` is the color of plain text, `restore` is from plainBrackets(). */
export function finishMermaid(root, ink = '#333', restore = text => text) {
  for (const label of root.querySelectorAll('text')) {
    applyTags(label);
    // The space between two words is the first character of a part, and some programs that show SVG files drop it there.
    if (label.querySelector('.text-inner-tspan')) label.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
  }
  const walker = document.createTreeWalker(root, 4);
  while (walker.nextNode()) if (walker.currentNode.data !== restore(walker.currentNode.data)) walker.currentNode.data = restore(walker.currentNode.data);
  // The names of the sections of a journey have the color of the box behind them.
  for (const label of root.querySelectorAll('text.journey-section')) label.style.fill = ink;
  // The names of short states stand at the left edge.
  for (const label of root.querySelectorAll('.statediagram-state > .label')) {
    const texts = label.querySelectorAll('text'), place = /^\s*translate\(\s*[-\d.e]+[\s,]+([-\d.e]+)\s*\)\s*$/.exec(label.getAttribute('transform') || '');
    if (texts.length !== 1 || !place || !label.parentNode.querySelector(':scope > .label-container')) continue;
    label.setAttribute('transform', `translate(0, ${place[1]})`);
    texts[0].setAttribute('text-anchor', 'middle');
  }
}
/**
 * Returns the drawing as text that is valid in an SVG file, without scripts, embedded HTML and shapes from elsewhere.
 * Links stay. `sheet` is the color behind the drawing, and finish(root) can change the clean drawing.
 */
export async function cleanDrawing(markup, { sheet, finish } = {}) {
  const { default: purifier } = await import('dompurify');
  const root = purifier.sanitize(markup, { USE_PROFILES: { svg: true, svgFilters: true }, ADD_TAGS: ['use'], RETURN_DOM: true }).querySelector('svg');
  if (!root) throw new Error('The drawing is empty.');
  for (const node of root.querySelectorAll('use')) if (!(node.getAttribute('href') ?? node.getAttributeNS(XLINK, 'href') ?? node.getAttribute('xlink:href') ?? '').startsWith('#')) node.remove();
  finish?.(root);
  if (sheet) root.style.backgroundColor = sheet;
  // The text of the page reader is not always valid in a file, for example &nbsp; and <br>.
  const text = new XMLSerializer().serializeToString(root);
  return text.includes(`xmlns="${SVG}"`) ? text : text.replace('<svg', `<svg xmlns="${SVG}"`);
}
/** Draws clean SVG text on a canvas of the given width, or smaller where the browser would not hold the height. Returns { canvas, blob }. */
export async function drawingPicture(markup, { width = 1400, sheet = '#ffffff' } = {}) {
  const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
  const [, , boxWidth, boxHeight] = (parsed.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const ratio = boxWidth > 0 && boxHeight > 0 ? boxHeight / boxWidth : 0;
  // Some browsers do not draw an SVG whose size is given in percent.
  if (ratio) { parsed.setAttribute('width', width); parsed.setAttribute('height', width * ratio); parsed.style.maxWidth = 'none'; }
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(parsed)], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('The browser could not draw this diagram as a picture. The SVG preview may still work.')); image.src = url; });
    const height = width * (ratio || image.naturalHeight / image.naturalWidth || 600 / width);
    const canvas = document.createElement('canvas');
    // Browsers hold canvases of different sizes, so the second try is one that all of them can hold.
    for (const [side, area] of [[65535, 100000000], [16384, 16000000]]) {
      const scale = Math.min(1, side / height, Math.sqrt(area / (width * height)));
      canvas.width = Math.max(1, Math.floor(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      if (canvasWorks(canvas)) break;
    }
    if (!canvasWorks(canvas)) throw new Error(`The browser has no room for a picture of ${canvas.width} × ${canvas.height} pixels. Use the SVG file.`);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = sheet;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(await withShadows(image, markup, canvas.width, canvas.height), 0, 0, canvas.width, canvas.height);
    return { canvas, blob: await imageBlob(canvas) };
  } finally { URL.revokeObjectURL(url); }
}
