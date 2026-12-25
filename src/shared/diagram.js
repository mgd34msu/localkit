// Turns the drawings of Mermaid and Graphviz into clean SVG files and PNG pictures.
import { canvasWorks, imageBlob } from './canvas.js';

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
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { canvas, blob: await imageBlob(canvas) };
  } finally { URL.revokeObjectURL(url); }
}
