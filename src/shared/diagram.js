// Turns the drawings of Mermaid and Graphviz into clean SVG files and PNG pictures.
import { canvasWorks, imageBlob } from './canvas.js';

const SVG = 'http://www.w3.org/2000/svg', XLINK = 'http://www.w3.org/1999/xlink';
const looks = { b: ['font-weight', 'bold'], strong: ['font-weight', 'bold'], i: ['font-style', 'italic'], em: ['font-style', 'italic'], u: ['text-decoration', 'underline'], s: ['text-decoration', 'line-through'] };
const tag = /<(\/?)(b|strong|i|em|u|s|small|big|sub|sup|span|font|code|center)(?![\w-])[^<>]*>(?:(?<=\s<[^<>]*>)\s)?/gi;
// The tags of a text that belong together. A type name such as List<U> or Stream<S> is never closed and stays as it is.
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
/** Corrects what Mermaid gets wrong when its labels are SVG text. `ink` is the color of plain text. */
export function finishMermaid(root, ink = '#333') {
  for (const label of root.querySelectorAll('text')) {
    applyTags(label);
    // The space between two words is the first character of a part, and some programs that show SVG files drop it there.
    if (label.querySelector('.text-inner-tspan')) label.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
  }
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
