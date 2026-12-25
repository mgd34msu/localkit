// Reads an SVG file into the elements of Vector Studio. readDrawing(text) returns
//   { elements, board, defs, sheet, about, removed, fixed }
//
// elements  rect { x, y, w, h, rx, ry }, ellipse { x, y, w, h }, line { x, y, x2, y2 }, polygon { points, open },
//           path { points, closed, rule } as in svg-path.js, and text { str, x, y, size, font, weight, italic, anchor }.
//           They share fill, stroke, strokeW and opacity, and where the file has them fillOpacity, strokeOpacity, cap,
//           join, miter, dash, dashOffset, crisp, svgId and title. fill and stroke are '#rrggbb', 'none' or 'currentColor'.
//           Everything else becomes a `raw` element that is shown and written as it was: { rawTag, rawInner, m, bbox,
//           view, needs }. rawInner is markup, m the matrix that brings it onto the artboard, bbox its place there, view
//           the part of the markup's own space that holds all of it, and needs the ids of definitions that it uses. It
//           can also have `blend`, the way it mixes with what is below, and `hidden`.
// board     { w, h, px }: px is the size of one unit in pixels where the file says so and it is not 1.
// defs      the definitions that raw elements need, as markup by id. sheet: style rules for them.
// about     the title and the description of the file, as markup.
// removed   what the file may not hold, as in readSVG(). fixed: why elements are raw, as plain words with counts.
import { openSVG, readSVG } from './svg.js';
import { inTurns } from './turns.js';
import { ellipsePoints, IDENTITY, mapped, mappedBox, mappedPoints, multiply, numbersIn, readPath, rectPoints, rounded } from './svg-path.js';

const SVG = 'http://www.w3.org/2000/svg', XLINK = 'http://www.w3.org/1999/xlink';
const setOf = text => new Set(text.split(' '));
const groups = setOf('svg g a switch'), shapes = setOf('rect circle ellipse line polyline polygon path text image use');
const animations = setOf('animate animateMotion animateTransform set');
const painted = 'rect,circle,ellipse,line,polyline,polygon,path,text,image,use';
// A browser needs milliseconds for each picture, so many raw elements are put together into this many at most.
const MOST_RAW = 100;
// A <use> is replaced by what it shows, unless that would make the file much longer.
const MOST_COPIES = 2000;
const SMALLEST = 10, LARGEST = 8000; // sides of an artboard that the Studio is made for
const DIGITS = 6;
const ownGeometry = /(?:^|;)\s*(?:x|y|cx|cy|r|rx|ry|width|height|d)\s*:/;
const tidy = value => Math.round(value * 1e6) / 1e6;
const near = (a, b, by) => Math.abs(a - b) <= by;
const quoted = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const tidyBox = box => Object.fromEntries(Object.entries(box).map(([key, value]) => [key, tidy(value)]));
// The factor of a matrix that only moves and enlarges evenly, or 0.
const evenScale = ([a, b, c, d]) => near(b, 0, a * 1e-6) && near(c, 0, a * 1e-6) && near(a, d, a * 1e-6) ? a : 0;
// The factor of a matrix that keeps all angles, or 0.
const factorOf = ([a, b, c, d]) => {
  const size = Math.hypot(a, b), by = size * 1e-6;
  return (near(a, d, by) && near(b, -c, by)) || (near(a, -d, by) && near(b, c, by)) ? size : 0;
};

const inverse = ([a, b, c, d, e, f]) => { const by = a * d - b * c; return [d / by, -b / by, -c / by, a / by, (c * f - d * e) / by, (b * e - a * f) / by]; };

const toMarkup = node => new XMLSerializer().serializeToString(node).replace(/<[a-z][^>]*>/gi, tag => tag.replace(/ xmlns(?::xlink)?="[^"]*"/g, ''));
const linkOf = node => node.getAttribute('href') ?? node.getAttributeNS(XLINK, 'href') ?? '';
const idIn = value => value.match(/url\(\s*["']?#((?:\\.|[^"')\\])+)/)?.[1].replace(/\\(.)/g, '$1');
// The ids that a piece of markup or CSS refers to.
const idsIn = text => [...new Set([...text.matchAll(/url\(\s*(?:&quot;|["'])?#([^"')&]+)|href="#([^"]+)"/g)].map(match => match[1] || match[2]))];

// Black, in a notation that files do not use. currentColor has this color where the file sets none, so it can be told from
// other black and stays what it is.
const PAGE_COLOR = 'color(xyz-d65 0 0 0)';
let probe;
// Newer notations such as oklch() are unknown to many programs that open the exported file, so they become plain ones.
function sampled(color) {
  probe ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = '#000';
  probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  return [r, g, b, a / 255];
}
// The color and opacity of a computed value such as 'rgba(1, 2, 3, 0.5)'. Returns null for a gradient or a pattern.
function paintOf(value, root) {
  if (value.startsWith('url(')) {
    if (root.ownerDocument.getElementById(idIn(value) ?? '')) return null;
    value = value.replace(/^url\((?:"(?:\\.|[^"\\])*"|[^)]*)\)\s*/, '') || 'none'; // Without its gradient it has the color behind that.
  }
  if (value === 'none') return ['none', 1];
  if (value === PAGE_COLOR) return ['currentColor', 1];
  if (/^context/.test(value)) return null;
  const parts = value.match(/^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/)?.slice(1) ?? sampled(value);
  return ['#' + parts.slice(0, 3).map(part => Math.round(Math.min(255, Math.max(0, part))).toString(16).padStart(2, '0')).join(''), Number(parts[3] ?? 1)];
}

// The size of the artboard, and the matrix that brings the space of the file onto it.
function boardOf(root) {
  const window = root.ownerDocument.defaultView;
  // A side in pixels, or 0 when the file leaves it to the page that shows it.
  const side = name => {
    const own = root.style[name];
    if (own && !/%|auto/.test(own)) return parseFloat(window.getComputedStyle(root)[name]) || 0;
    const length = root[name].baseVal;
    return root.hasAttribute(name) && length.unitType !== 2 && length.value > 0 ? length.value : 0;
  };
  const width = side('width'), height = side('height');
  const [left, top, w, h] = numbersIn(root.getAttribute('viewBox'));
  if (!(w > 0 && h > 0)) {
    // Without any size, the artboard holds the whole drawing.
    const box = width && height ? null : root.getBBox();
    const size = { w: width || Math.max(800, Math.ceil(box.x + box.width) || 0), h: height || Math.max(600, Math.ceil(box.y + box.height) || 0) };
    return { board: { w: rounded(size.w), h: rounded(size.h) }, m: IDENTITY, space: size };
  }
  let board = { w, h }, px = width ? width / w : height ? height / h : 1, m = [1, 0, 0, 1, -left, -top];
  if (width && height) {
    const { align, meetOrSlice } = root.preserveAspectRatio.baseVal;
    const across = width / w, down = height / h;
    if (align === 1) {
      if (!near(across, down, across * .002)) { board = { w: width, h: height }; px = 1; m = multiply([across, 0, 0, down, 0, 0], m); }
    } else {
      px = meetOrSlice === 2 ? Math.max(across, down) : Math.min(across, down);
      // The drawing may show more than its viewBox where the proportions differ.
      if (!near(width / px, w, .5 / px) || !near(height / px, h, .5 / px)) {
        const place = align > 1 ? [(align - 2) % 3 / 2, Math.floor((align - 2) / 3) / 2] : [.5, .5];
        board = { w: width / px, h: height / px };
        m = [1, 0, 0, 1, (board.w - w) * place[0] - left, (board.h - h) * place[1] - top];
      }
    }
  }
  // Very large and very small units, such as hundredths of a millimeter, are turned into pixels.
  const longest = Math.max(board.w, board.h);
  if (longest > LARGEST || longest < SMALLEST) {
    const natural = longest * px <= LARGEST && longest * px >= SMALLEST && px !== 1;
    const by = natural ? px : 10 ** (longest > LARGEST ? -Math.ceil(Math.log10(longest / 4000)) : Math.ceil(Math.log10(100 / longest)));
    board = { w: board.w * by, h: board.h * by };
    m = multiply([by, 0, 0, by, 0, 0], m);
    px /= by;
  }
  if (board.w !== w || board.h !== h) board = { w: Math.max(.01, rounded(board.w)), h: Math.max(.01, rounded(board.h)) };
  return { board: { w: tidy(board.w), h: tidy(board.h), ...near(px, 1, 1e-3) ? {} : { px: tidy(px) } }, m, space: { w, h } };
}

// Browsers turn a whole drawing around its middle when its svg element has a transform.
function turned({ board, m, space }, root) {
  const look = root.ownerDocument.defaultView.getComputedStyle(root), own = look.transform?.match(/^matrix\((.+)\)$/)?.[1].split(',').map(Number);
  if (!own || !(own[0] * own[3] - own[1] * own[2])) return { board, m, space };
  const px = board.px ?? 1, [left, top] = look.transformOrigin.split(' ').map(parseFloat);
  const x = left / parseFloat(look.width) * board.w, y = top / parseFloat(look.height) * board.h;
  return { board, space, m: [[1, 0, 0, 1, x, y], [...own.slice(0, 4), own[4] / px, own[5] / px], [1, 0, 0, 1, -x, -y], m].reduce(multiply) };
}

// The elements that hover rules, media queries and other rules of a style sheet can change.
function changeable(root) {
  const found = new Set();
  const look = rules => {
    for (const rule of rules) {
      if (rule.selectorText) {
        const plain = rule.selectorText.replace(/:(?:hover|focus(?:-within|-visible)?|active|target|visited|link|any-link)\b/g, ':not(_)');
        try { for (const node of root.ownerDocument.querySelectorAll(plain)) found.add(node); } catch { found.add(root); }
      } else if (rule.cssRules && !rule.name) look(rule.cssRules);
      else if (rule.cssRules && !/keyframes/i.test(rule.cssText)) look(rule.cssRules);
    }
  };
  for (const sheet of root.ownerDocument.styleSheets) look(sheet.cssRules);
  return found;
}

// Puts what a <use> shows in its place, so that it can be edited, and returns that group. Returns null when the <use>
// has to stay, and false when it shows itself, which browsers leave out. `room` counts the elements that may still be
// added, and `sources` holds what each group was made from.
function shownUse(node, { room, sources }) {
  const page = node.ownerDocument, target = page.getElementById(linkOf(node).slice(1)), style = node.getAttribute('style') ?? '';
  const within = new Set();
  for (let around = node; around; around = around.parentNode) within.add(around).add(sources.get(around));
  if (target && (within.has(target) || sources.has(target) && within.has(sources.get(target)))) return false;
  if (!target || ownGeometry.test(style) || /transform|translate|scale|rotate|offset/.test(style)) return null;
  if (['clip-path', 'mask', 'filter'].some(name => node.hasAttribute(name)) || target.querySelector([...animations].join())) return null;
  const parts = target.querySelectorAll('*').length + 1;
  if (parts > room.left) return null;
  room.left -= parts;
  const group = page.createElementNS(SVG, 'g');
  for (const { name, value } of node.attributes) if (!/^(?:x|y|width|height|href|xlink:href)$/.test(name)) group.setAttribute(name, value);
  const x = node.x.baseVal.value, y = node.y.baseVal.value;
  if (x || y) group.setAttribute('transform', `${node.getAttribute('transform') ?? ''} translate(${x} ${y})`.trim());
  let copy = target.cloneNode(true);
  // Uses in the target that already became groups count as well, and their copies too.
  const made = [...sources].filter(([group]) => target.contains(group));
  if (made.length) {
    const before = [target, ...target.querySelectorAll('*')], after = [copy, ...copy.querySelectorAll('*')];
    for (const [group, from] of made) {
      const same = after[before.indexOf(group)];
      if (within.has(from)) same.remove();
      else sources.set(same, from);
    }
  }
  if (/^(?:symbol|svg)$/.test(target.localName)) {
    const picture = page.createElementNS(SVG, 'svg');
    for (const { name, value } of target.attributes) picture.setAttribute(name, value);
    for (const side of ['width', 'height']) if (node.hasAttribute(side)) picture.setAttribute(side, node.getAttribute(side));
    picture.append(...copy.childNodes);
    copy = picture;
  }
  for (const part of [copy, ...copy.querySelectorAll('[id]')]) part.removeAttribute('id');
  group.append(copy);
  node.replaceWith(group);
  sources.set(group, target);
  return group;
}

// ---- Shapes and text
const joins = setOf('miter round bevel');
// The colors and the outline of an element, or the reason why only the browser can draw them. `factor` is what its lines
// are enlarged by, or 0 when they come out uneven.
function styleFrom(node, look, factor, { root, opacity }) {
  const fill = paintOf(look.fill, root), stroke = paintOf(look.stroke, root);
  if (!fill || !stroke) return /pattern/i.test(root.ownerDocument.getElementById(idIn(fill ? look.stroke : look.fill) ?? '')?.localName) ? 'patterns' : 'gradients';
  // What is fully transparent counts as absent, so that a color chosen for it can be seen.
  if (!(fill[1] * look.fillOpacity)) fill[0] = 'none';
  if (!(stroke[1] * look.strokeOpacity)) stroke[0] = 'none';
  const width = parseFloat(look.strokeWidth), isLined = stroke[0] !== 'none' && width > 0;
  const style = { fill: fill[0], stroke: stroke[0], strokeW: tidy(width * (factor || 1)), opacity: tidy(opacity) };
  if (fill[0] !== 'none' && fill[1] * look.fillOpacity < 1) style.fillOpacity = tidy(fill[1] * look.fillOpacity);
  if (look.shapeRendering === 'crispEdges') style.crisp = true;
  if (!isLined) return style;
  if (!factor) return 'unevenly scaled lines';
  if (look.vectorEffect !== 'none') return 'lines of a fixed width';
  if (fill[0] !== 'none' && /^(?:markers )?stroke/.test(look.paintOrder)) return 'lines below their shape';
  if (!joins.has(look.strokeLinejoin) || look.strokeWidth.includes('%')) return 'special lines';
  if (stroke[1] * look.strokeOpacity < 1) style.strokeOpacity = tidy(stroke[1] * look.strokeOpacity);
  if (look.strokeLinecap !== 'butt') style.cap = look.strokeLinecap;
  if (look.strokeLinejoin !== 'miter') style.join = look.strokeLinejoin;
  style.miter = Number(look.strokeMiterlimit);
  if (look.strokeDasharray !== 'none') {
    const dash = look.strokeDasharray.split(/,\s*|\s+/).map(parseFloat);
    if (look.strokeDasharray.includes('%') || node.hasAttribute('pathLength')) return 'special lines';
    if (dash.some(part => part > 0)) style.dash = dash.map(part => tidy(part * factor));
    if (style.dash && parseFloat(look.strokeDashoffset)) style.dashOffset = tidy(parseFloat(look.strokeDashoffset) * factor);
  }
  return style;
}
// The two radii of an ellipse or of round corners. One that is missing is like the other.
function radii(node) {
  const [rx, ry] = ['rx', 'ry'].map(name => node.hasAttribute(name) && node[name].baseVal.value >= 0 && !/auto/.test(node.getAttribute(name)) ? node[name].baseVal.value : undefined);
  return [rx ?? ry ?? 0, ry ?? rx ?? 0];
}
// Returns an element, the reason why there is none, or null when the browser draws nothing either.
function shapeFrom(node, look, full, context) {
  const name = node.localName;
  if (name === 'image') return linkOf(node) ? 'pictures' : null;
  if (name === 'use') return context.root.ownerDocument.getElementById(linkOf(node).slice(1)) ? 'reused shapes' : null;
  if (ownGeometry.test(node.getAttribute('style') ?? '')) return 'sizes set by styles';
  if (['line', 'polyline', 'polygon', 'path'].includes(name) && ['markerStart', 'markerMid', 'markerEnd'].some(marker => context.root.ownerDocument.getElementById(idIn(look[marker]) ?? ''))) return 'arrowheads';
  const factor = factorOf(full), [a, b, c, d] = full, by = factor * 1e-6 || 1e-9;
  const style = styleFrom(node, look, factor, context);
  if (typeof style === 'string') return style;
  const isLined = style.stroke !== 'none' && style.strokeW > 0;
  // Boxes stay boxes when they are only moved and enlarged.
  const isUpright = near(b, 0, by) && near(c, 0, by) && a > 0 && d > 0 && (!isLined || near(a, d, by));
  const box = (x, y, w, h) => { const at = mapped(full, x, y); return { x: tidy(at.x), y: tidy(at.y), w: tidy(w * a), h: tidy(h * d) }; };
  const path = (points, closed) => ({ type: 'path', points: mappedPoints(full, points, DIGITS), closed, ...style });
  if (name === 'rect') {
    const x = node.x.baseVal.value, y = node.y.baseVal.value, w = node.width.baseVal.value, h = node.height.baseVal.value, [rx, ry] = radii(node);
    if (!(w > 0 && h > 0)) return null;
    const isRound = rx > 0 && ry > 0;
    if (!isUpright) return path(rectPoints(x, y, w, h, rx, ry), true);
    return { type: 'rect', ...box(x, y, w, h), ...isRound ? { rx: tidy(Math.min(rx, w / 2) * a), ry: tidy(Math.min(ry, h / 2) * d) } : {}, ...style };
  }
  if (name === 'circle' || name === 'ellipse') {
    const [rx, ry] = name === 'circle' ? [node.r.baseVal.value, node.r.baseVal.value] : radii(node), cx = node.cx.baseVal.value, cy = node.cy.baseVal.value;
    if (!(rx > 0 && ry > 0)) return null;
    return isUpright ? { type: 'ellipse', ...box(cx - rx, cy - ry, rx * 2, ry * 2), ...style } : path(ellipsePoints(cx, cy, rx, ry), true);
  }
  if (name === 'line') {
    const from = mapped(full, node.x1.baseVal.value, node.y1.baseVal.value), to = mapped(full, node.x2.baseVal.value, node.y2.baseVal.value);
    return { type: 'line', x: tidy(from.x), y: tidy(from.y), x2: tidy(to.x), y2: tidy(to.y), ...style, fill: 'none' };
  }
  if (style.fill !== 'none' && look.fillRule === 'evenodd') style.rule = 'evenodd';
  if (name === 'path') {
    const { points, closed } = readPath(node.getAttribute('d'));
    return points.length ? path(points, closed) : null;
  }
  const numbers = numbersIn(node.getAttribute('points')), points = [];
  for (let i = 0; i + 1 < numbers.length; i += 2) points.push({ x: numbers[i], y: numbers[i + 1] });
  return points.length ? { type: 'polygon', points: mappedPoints(full, points, DIGITS), ...name === 'polyline' ? { open: true } : {}, ...style } : null;
}
const plainText = {
  direction: 'ltr', writingMode: 'horizontal-tb', letterSpacing: 'normal|0px', wordSpacing: 'normal|0px', dominantBaseline: 'auto|alphabetic', alignmentBaseline: 'auto|baseline|alphabetic',
  baselineShift: 'baseline|0px', textDecorationLine: 'none', fontStretch: '100%|normal', fontVariant: 'normal', fontFeatureSettings: 'normal', fontVariationSettings: 'normal', textTransform: 'none',
};
// Browsers have a smallest font size for pages, but none for pictures. So plain values are read from the file.
function fontSizeOf(node, window) {
  const [, value, unit] = (node.style.fontSize || node.getAttribute('font-size') || '1em').trim().match(/^([\d.]+(?:e[-+]?\d+)?)(px|em|%|)$/i) ?? [];
  const isRelative = unit === 'em' || unit === '%';
  if (!value || isRelative && node.parentNode.namespaceURI !== SVG) return parseFloat(window.getComputedStyle(node).fontSize);
  return isRelative ? fontSizeOf(node.parentNode, window) * value / (unit === '%' ? 100 : 1) : Number(value);
}
// Some programs write the length of every text. It changes nothing where the same font is at hand.
function hasOwnLength(node) {
  if (!node.hasAttribute('textLength')) return true;
  const asked = node.textLength.baseVal.value, value = node.getAttribute('textLength');
  node.removeAttribute('textLength');
  const own = node.getComputedTextLength();
  node.setAttribute('textLength', value);
  return near(own, asked, asked * .005);
}
function textFrom(node, look, full, context) {
  if (!node.textContent.trim()) return null;
  let run = node, x = 0, y = 0;
  // Editable is one run of text in one place. Many programs put it into a tspan, or into several around each other.
  for (;;) {
    if (['dx', 'dy', 'rotate'].some(name => run.hasAttribute(name)) || !hasOwnLength(run)) return 'text with several positions';
    for (const [name, use] of [['x', value => { x = value; }], ['y', value => { y = value; }]]) {
      if (!run.hasAttribute(name)) continue;
      if (run[name].baseVal.numberOfItems !== 1) return 'text with several positions';
      use(run[name].baseVal.getItem(0).value);
    }
    const parts = [...run.childNodes].filter(part => part.nodeType === 1 ? !/^(?:title|desc|metadata)$/.test(part.localName) : part.data?.trim());
    if (parts.every(part => part.nodeType !== 1)) break;
    if (parts.length > 1 || parts[0].localName !== 'tspan') return 'text with several styles or lines';
    [run] = parts;
    const inner = context.window.getComputedStyle(run);
    if (inner.display === 'none' || inner.visibility !== look.visibility) return 'text with several styles or lines';
  }
  const type = context.window.getComputedStyle(run), scale = evenScale(full);
  const style = styleFrom(run, type, scale, context);
  if (typeof style === 'string') return style;
  if (!scale) return 'turned or stretched text';
  for (const part of [look, type]) if (Object.entries(plainText).some(([name, values]) => part[name] && !values.split('|').includes(part[name]))) return 'special text settings';
  if (!/^(?:normal|italic)$/.test(type.fontStyle)) return 'special text settings';
  const families = type.fontFamily.toLowerCase();
  if (context.embedded.some(name => families.includes(name))) return 'embedded fonts';
  const words = [...run.childNodes].map(part => part.data ?? '').join('');
  const at = mapped(full, x, y);
  delete style.crisp;
  return {
    type: 'text', str: /^(?:pre|preserve|break-spaces)/.test(type.whiteSpace) ? words.replace(/[\t\n\r]/g, ' ') : words.replace(/[\t\n\r ]+/g, ' ').trim(),
    x: tidy(at.x), y: tidy(at.y), size: tidy(fontSizeOf(run, context.window) * scale), font: type.fontFamily, weight: Number(type.fontWeight) || 400,
    ...type.fontStyle === 'italic' ? { italic: true } : {}, ...look.textAnchor === 'start' ? {} : { anchor: look.textAnchor }, ...style,
  };
}

// ---- The drawing
const contains = (outer, inner, by) => outer.x <= inner.x + by && outer.y <= inner.y + by && outer.x + outer.w >= inner.x + inner.w - by && outer.y + outer.h >= inner.y + inner.h - by;
const joinedBox = (a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };
const sharedBox = (a, b) => { const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y); return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) }; };
const screenBox = node => { const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, w: width, h: height }; };
const innerBox = node => { const { x, y, width, height } = node.getBBox(); return { x, y, w: width, h: height }; };
const passed = setOf('clipPath mask pattern marker');
const inherited = setOf('fill fill-rule fill-opacity stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset clip-rule color font-family font-size font-weight font-style text-anchor visibility');
const notOnGroups = setOf('width height viewBox preserveAspectRatio x y version baseProfile zoomAndPan contentScriptType contentStyleType enable-background');

function* drawingSteps({ root, removed, fonts, rest, board, m: base, space }) {
  const page = root.ownerDocument, window = page.defaultView;
  const back = root.getScreenCTM().inverse();
  const matrixOf = node => { const { a, b, c, d, e, f } = back.multiply(node.getScreenCTM()); return [a, b, c, d, e, f]; };
  // Browsers need longer for getScreenCTM() the deeper an element lies, so plain transforms are added up here.
  const innerMatrix = (node, outer) => {
    if (node.localName === 'svg' || ['style', 'transform-origin', 'transform-box'].some(name => node.hasAttribute(name))) return matrixOf(node);
    const list = node.transform.baseVal;
    for (let i = 0; i < list.numberOfItems; i++) { const { a, b, c, d, e, f } = list.getItem(i).matrix; outer = multiply(outer, [a, b, c, d, e, f]); }
    return outer;
  };
  const embedded = [...fonts.matchAll(/font-family:\s*(?:"([^"]+)"|'([^']+)'|([^;}]+))/gi)].map(match => (match[1] ?? match[2] ?? match[3]).trim().toLowerCase());
  const seen = mappedBox(inverse(base), { x: 0, y: 0, w: board.w, h: board.h }); // what the artboard shows
  const near0 = Math.max(seen.w, seen.h) * 1e-4;
  const animated = new Set();
  for (const node of [...root.querySelectorAll([...animations].join())]) {
    // An animation can name its element. Below that element it does the same, and they stay together.
    const target = linkOf(node) && page.getElementById(linkOf(node).slice(1));
    if (target && target !== node.parentNode && !target.contains(node)) target.append(node);
    animated.add(node.parentNode);
  }
  const changing = rest ? changeable(root) : new Set();
  const copies = { room: { left: rest ? 0 : MOST_COPIES }, sources: new Map() }, idle = new Set();

  // Whether a clip path or the edge of an inner picture cuts nothing off that the artboard would show.
  const isIdle = (node, box, m) => {
    if (Math.abs(m[1]) + Math.abs(m[2]) > 1e-9 && Math.abs(m[0]) + Math.abs(m[3]) > 1e-9) return false;
    const area = mappedBox(m, box);
    return contains(area, seen, near0) || contains(area, screenBox(node), near0);
  };
  const clipBox = node => {
    if (node.localName === 'rect') return node.rx.baseVal.value || node.ry.baseVal.value ? null : { x: node.x.baseVal.value, y: node.y.baseVal.value, w: node.width.baseVal.value, h: node.height.baseVal.value };
    if (node.localName !== 'path') return null;
    const { points } = readPath(node.getAttribute('d')), [a, b, c, d] = points;
    if (points.length !== 4 || points.some(point => point.c1 || point.move)) return null;
    const isBox = (a.x === b.x && b.y === c.y && c.x === d.x && d.y === a.y) || (a.y === b.y && b.x === c.x && c.y === d.y && d.x === a.x);
    return isBox ? { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y), w: Math.abs(a.x - c.x), h: Math.abs(a.y - c.y) } : null;
  };
  const cutsNothing = (node, look, m) => {
    const clip = page.getElementById(idIn(look.clipPath) ?? '');
    if (!look.clipPath.startsWith('url(')) return false;
    if (!clip) return Boolean(idle.add(node)); // Browsers ignore a clip path that is not there.
    const [shape, ...others] = clip.children;
    if (clip.localName !== 'clipPath' || !shape || others.length || [clip, shape].some(part => ['transform', 'clip-path', 'style', 'display', 'visibility'].some(name => part.hasAttribute(name))) || clip.getAttribute('clipPathUnits') === 'objectBoundingBox') return false;
    const box = clipBox(shape);
    return Boolean(box && isIdle(node, box, m) && idle.add(node));
  };
  const overlap = node => {
    const parts = [...node.querySelectorAll(painted)].filter(part => !part.closest('defs,symbol,clipPath,mask,marker,pattern'));
    if (parts.length > 150) return true;
    const boxes = parts.map(screenBox);
    return boxes.some((a, i) => boxes.some((b, j) => { if (j <= i) return false; const { w, h } = sharedBox(a, b); return w > near0 && h > near0; }));
  };
  // The reason why an element with all that is in it has to stay as it is.
  const reasonFor = (node, look, m) => {
    if (changing.has(node)) return 'style rules for some screens or for the pointer';
    if (animated.has(node) || (look.animationName ?? 'none') !== 'none') return 'animations';
    if (look.clipPath !== 'none' && !cutsNothing(node, look, m)) return 'clipping';
    if (!/^none/.test(look.mask || 'none') || node.hasAttribute('mask') && node.getAttribute('mask') !== 'none') return 'masks';
    if (look.filter !== 'none') return 'filters';
    if (look.mixBlendMode !== 'normal') return 'blending';
    if (node.parentNode.localName !== 'switch' && (node.hasAttribute('systemLanguage') || node.hasAttribute('requiredExtensions'))) return 'language choices';
    return '';
  };

  let items = [];
  const open = [{ node: root, m: IDENTITY, opacity: 1 }];
  while (open.length) {
    yield;
    const { node, m: outer, opacity: above } = open.pop(), name = node.localName;
    if (node.namespaceURI !== SVG || !groups.has(name) && !shapes.has(name)) continue;
    const look = window.getComputedStyle(node), holds = groups.has(name);
    const hides = look.display === 'none' || look.visibility !== 'visible' && !(holds && node.querySelector('[visibility],[style*="visibility"]'));
    if (hides) {
      if (node.matches(painted) || node.querySelector(painted)) items.push({ node, hidden: true, reason: 'hidden parts' });
      continue;
    }
    const m = node === root ? outer : innerMatrix(node, outer);
    const opacity = above * look.opacity;
    let reason = reasonFor(node, look, m);
    const group = name === 'use' && !reason ? shownUse(node, copies) : null;
    if (group === false) continue;
    if (group) { open.push({ node: group, m: outer, opacity: above }); continue; }
    if (!holds) {
      const made = reason || (name === 'text' ? textFrom : shapeFrom)(node, look, multiply(base, m), { root, window, opacity, embedded });
      if (made && typeof made === 'object') items.push({ node, element: made });
      else if (made) items.push({ node, reason: made, blend: look.mixBlendMode });
      continue;
    }
    if (!reason && look.opacity < 1 && overlap(node)) reason = 'transparent groups';
    if (!reason && name === 'svg' && node !== root && look.overflowX !== 'visible') {
      const box = { x: node.x.baseVal.value, y: node.y.baseVal.value, w: node.width.baseVal.value, h: node.height.baseVal.value };
      if (!(box.w > 0 && box.h > 0)) continue;
      if (!isIdle(node, box, outer)) reason = 'clipping';
    }
    let parts = [...node.children];
    if (name === 'switch') {
      if (parts.some(part => part.hasAttribute('systemLanguage'))) reason ||= 'language choices';
      parts = parts.filter(part => !part.hasAttribute('requiredExtensions') && (groups.has(part.localName) || shapes.has(part.localName))).slice(0, 1);
    }
    if (reason) items.push({ node, reason, blend: look.mixBlendMode });
    else for (const part of parts.reverse()) open.push({ node: part, m, opacity });
  }

  const fixed = new Map();
  for (const { element, reason } of items) if (!element) fixed.set(reason, (fixed.get(reason) ?? 0) + 1);
  const total = items.length;
  items = bunches(items);

  // Definitions, with the values that they take from the elements around them.
  const defs = {}, sheet = [fonts, rest].filter(Boolean).join('\n'), sheetIds = idsIn(rest);
  const needsOf = markup => {
    const needs = new Set(), look = [...idsIn(markup), ...sheetIds];
    for (let id; (id = look.pop()) !== undefined;) {
      if (needs.has(id)) continue;
      const node = page.getElementById(id);
      if (!node) continue;
      needs.add(id);
      if (!Object.hasOwn(defs, id)) {
        const copy = node.cloneNode(true);
        if (passed.has(node.localName)) for (let around = node.parentNode; around && around !== page; around = around.parentNode) {
          for (const { name, value } of around.attributes) if (inherited.has(name) && !copy.hasAttribute(name)) copy.setAttribute(name, value);
        }
        defs[id] = toMarkup(copy);
      }
      look.push(...idsIn(defs[id]));
    }
    return [...needs];
  };
  const openTag = node => {
    const name = /^(?:a|switch)$/.test(node.localName) ? 'g' : node.localName, copy = page.createElementNS(SVG, node === root ? 'g' : name);
    for (const { name: key, value } of node.attributes) {
      if (/^xmlns|^(?:href|xlink:href)$/.test(key) || !rest && (key === 'id' || key === 'class')) continue;
      if (key === 'clip-path' && idle.has(node)) continue;
      if (node !== root || !notOnGroups.has(key) && !/^(?:data-|aria-|role$)/.test(key)) copy.setAttribute(key, value);
    }
    return toMarkup(copy).replace(/\s*\/>$/, '>');
  };
  // The markup of one element with the groups around it, up to the drawing itself.
  const around = new Map();
  const shellOf = node => {
    if (!around.has(node)) {
      const [start, end] = node === root ? ['', ''] : shellOf(node.parentNode), tag = openTag(node), name = tag.match(/^<([\w:]+)/)[1];
      around.set(node, tag === '<g>' ? [start, end] : [start + tag, `</${name}>` + end]);
    }
    return around.get(node);
  };
  const boxOf = node => {
    const m = node === root ? IDENTITY : matrixOf(node);
    let box = innerBox(node);
    const clip = page.getElementById(idIn(window.getComputedStyle(node).clipPath) ?? '');
    if (clip?.localName === 'clipPath' && clip.children.length && clip.getAttribute('clipPathUnits') !== 'objectBoundingBox') {
      const cut = [...clip.children].map(part => { const own = part.transform?.baseVal.consolidate()?.matrix; return mappedBox(own ? [own.a, own.b, own.c, own.d, own.e, own.f] : IDENTITY, innerBox(part)); }).reduce(joinedBox);
      if (cut.w && cut.h) box = sharedBox(box, cut);
    }
    return mappedBox(m, box);
  };
  // The box that holds everything an element paints. Browsers report shapes without their lines and arrowheads.
  function* viewOf(node) {
    let view = null;
    for (const leaf of node.matches(painted) ? [node] : node.querySelectorAll(painted)) {
      yield;
      const box = screenBox(leaf);
      if (!box.x && !box.y && !box.w && !box.h) continue; // It is not drawn itself.
      const target = leaf.localName === 'use' && page.getElementById(linkOf(leaf).slice(1));
      let reach = 0;
      for (const part of target ? [leaf, target, ...target.querySelectorAll('*')] : [leaf]) {
        const look = window.getComputedStyle(part), width = parseFloat(look.strokeWidth) || 0;
        if (look.stroke !== 'none') reach = Math.max(reach, width * (look.strokeLinejoin === 'miter' ? Math.max(1, look.strokeMiterlimit) : 1));
        for (const name of ['markerStart', 'markerMid', 'markerEnd']) {
          const marker = page.getElementById(idIn(look[name] ?? '') ?? '');
          if (marker?.localName === 'marker') reach = Math.max(reach, (marker.markerUnits.baseVal === 1 ? 1 : width) * Math.hypot(marker.markerWidth.baseVal.value, marker.markerHeight.baseVal.value));
        }
      }
      const [a, b, c, d] = matrixOf(leaf), by = reach * Math.max(Math.hypot(a, b), Math.hypot(c, d));
      const whole = { x: box.x - by, y: box.y - by, w: box.w + by * 2, h: box.h + by * 2 };
      view = view ? joinedBox(view, whole) : whole;
    }
    return view;
  }
  function* rawFrom({ nodes, hidden, blend }) {
    let inner = '';
    for (let i = 0; i < nodes.length;) {
      const parent = nodes[i].parentNode, [start, end] = nodes[i] === root ? ['', ''] : shellOf(parent);
      inner += start;
      for (; i < nodes.length && nodes[i].parentNode === parent; i++) inner += nodes[i] === root ? openTag(root) + [...root.children].filter(part => !/^(?:title|desc|style|metadata)$/.test(part.localName)).map(toMarkup).join('') + '</g>' : toMarkup(nodes[i]);
      inner += end;
    }
    // Lengths in percent and rules for the page need the picture that they were made for around them.
    if (rest || /="[^"]*\d%[\s",;)]/.test(inner)) {
      const names = rest ? ['id', 'class'].filter(name => root.hasAttribute(name)).map(name => ` ${name}="${quoted(root.getAttribute(name))}"`).join('') : '';
      inner = `<svg width="${tidy(space.w)}" height="${tidy(space.h)}" overflow="visible"${names}>${inner}</svg>`;
    }
    const raw = { type: 'raw', rawTag: nodes.length > 1 ? 'group' : nodes[0].localName, rawInner: inner, needs: needsOf(inner), m: base.map((value, i) => i < 4 ? Number(value.toPrecision(12)) : tidy(value)) };
    if (hidden) return { ...raw, hidden: true, bbox: { x: 0, y: 0, w: 0, h: 0 }, view: null };
    let box = nodes.map(boxOf).reduce(joinedBox), view = box;
    for (const node of nodes) { const part = yield* viewOf(node); if (part) view = joinedBox(view, part); }
    const margin = Math.max(view.w, view.h) * .1 + near0 * 100;
    if (/\bfilter\b/.test(inner)) view = joinedBox({ x: view.x - view.w, y: view.y - view.h, w: view.w * 3, h: view.h * 3 }, seen);
    view = { x: view.x - margin, y: view.y - margin, w: view.w + margin * 2, h: view.h + margin * 2 };
    box = mappedBox(base, box);
    return { ...raw, ...blend && blend !== 'normal' ? { blend } : {}, bbox: tidyBox(box), view: tidyBox(view) };
  }
  const elements = [];
  const background = paintOf(window.getComputedStyle(root).backgroundColor, root);
  if (background?.[1] > 0) elements.push({ type: 'rect', name: 'Background', x: 0, y: 0, w: board.w, h: board.h, fill: background[0], stroke: 'none', strokeW: 0, opacity: background[1] });
  for (const item of items) {
    yield;
    const [node] = item.nodes, element = item.element ?? (yield* rawFrom(item));
    const title = item.nodes.length > 1 || node === root ? '' : [...node.children].find(part => part.localName === 'title')?.textContent.trim();
    const name = item.nodes.length > 1 || node === root ? '' : (title || node.id).slice(0, 60);
    if (name) element.name = name;
    if (title && element.type !== 'raw') element.title = title;
    if (item.nodes.length === 1 && node.id) element.svgId = node.id;
    elements.push(element);
  }
  return {
    elements, board, defs, sheet: Object.keys(defs).length || elements.some(element => element.type === 'raw') ? sheet : '',
    about: [...root.children].filter(part => /^(?:title|desc)$/.test(part.localName)).map(toMarkup).join(''),
    removed, fixed: [...fixed].map(([reason, count]) => ({ reason, count })), total,
  };
}
// Puts raw elements together that follow each other, when there are very many. If shapes stand between them, those go along.
function bunches(items) {
  const one = ({ node, ...item }) => ({ ...item, nodes: [node] });
  const raws = items.filter(item => !item.element), blended = raws.filter(({ blend }) => blend && blend !== 'normal').length;
  if (raws.length <= MOST_RAW) return items.map(one);
  if (blended > MOST_RAW) return [{ nodes: items.filter(({ hidden }) => !hidden).map(({ node }) => node) }];
  const most = Math.ceil(raws.length / MOST_RAW), list = [];
  for (const item of items) {
    const last = list.at(-1);
    if (!item.element && last && !last.element && !last.blend && !item.blend?.replace('normal', '') && Boolean(last.hidden) === Boolean(item.hidden) && last.nodes.length < most) last.nodes.push(item.node);
    else list.push({ ...one(item), blend: item.blend?.replace('normal', '') });
  }
  if (list.filter(item => !item.element).length <= MOST_RAW * 3) return list;
  const size = Math.ceil(items.length / MOST_RAW), visible = items.filter(({ hidden }) => !hidden);
  return Array.from({ length: Math.ceil(visible.length / size) }, (_, i) => visible.slice(i * size, (i + 1) * size))
    .flatMap(part => part.some(item => !item.element) ? [{ nodes: part.map(({ node }) => node) }] : part.map(one));
}

export async function readDrawing(text) {
  const frame = document.createElement('iframe');
  // The browser lays the drawing out in a page of its own, where its styles meet no others and no script can run.
  frame.sandbox = 'allow-same-origin';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:0;top:0;width:800px;height:600px;border:0;visibility:hidden;pointer-events:none';
  const link = URL.createObjectURL(new Blob([`<svg xmlns="${SVG}"/>`], { type: 'image/svg+xml' }));
  try {
    await new Promise((resolve, reject) => { frame.onload = resolve; frame.onerror = reject; frame.src = link; document.body.append(frame); });
    const page = frame.contentDocument, file = await openSVG(text, page), { root, fonts, rest } = file;
    if (fonts || rest) {
      const block = page.createElementNS(SVG, 'style');
      block.textContent = [fonts, rest].filter(Boolean).join('\n');
      root.prepend(block);
    }
    if (!root.hasAttribute('color')) {
      // Every rule of the file goes before one in a layer. The sheet is not among those of the file.
      const outside = new page.defaultView.CSSStyleSheet();
      outside.replaceSync(`@layer{:root{color:${PAGE_COLOR}}}`);
      page.adoptedStyleSheets = [outside];
    }
    const size = turned(boardOf(root), root), px = size.board.px ?? 1;
    // With the size of its own units the drawing has no scale of its own, and lengths in percent stay the same.
    for (const name of ['viewBox', 'preserveAspectRatio', 'transform', 'x', 'y']) root.removeAttribute(name);
    for (const name of ['width', 'height', 'min-width', 'max-width', 'min-height', 'max-height', 'margin', 'padding', 'transform']) root.style.removeProperty(name);
    if (!root.getAttribute('style')) root.removeAttribute('style');
    root.setAttribute('width', size.space.w);
    root.setAttribute('height', size.space.h);
    frame.style.width = Math.min(4000, Math.max(1, size.board.w * px)) + 'px';
    frame.style.height = Math.min(4000, Math.max(1, size.board.h * px)) + 'px';
    root.pauseAnimations?.();
    root.setCurrentTime?.(0);
    if (fonts) {
      root.getBBox();
      await Promise.race([page.fonts.ready, new Promise(resolve => setTimeout(resolve, 3000))]);
    }
    return await inTurns(drawingSteps({ ...file, ...size }));
  } finally {
    frame.remove();
    URL.revokeObjectURL(link);
  }
}

// Reads shapes that version 1.1.0 of Vector Studio kept as markup, because it could not draw them. Returns a map from the
// markup to { element, box }, without shapes that show nothing. `box` is { x, y, w } as version 1.1.0 stored it for a shape
// that nobody has moved. It measured in a drawing of 1 pixel inside `host`, where browsers report very different sizes
// for text, so the same is done here. Text on another artboard or another screen gives another width.
export async function readKept(markups, { w, h }, host) {
  const found = new Map(), side = value => Math.min(LARGEST, Math.max(SMALLEST, value));
  const drawing = (width, height, inner) => `<svg xmlns="${SVG}" viewBox="0 0 ${width} ${height}">${inner}</svg>`;
  const boxesOf = markup => {
    const small = document.createElement('div');
    small.style.cssText = 'position:absolute;visibility:hidden;width:1px;height:1px;overflow:hidden';
    small.append(document.importNode(new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement, true));
    host.append(small);
    try { return new Map([...small.firstChild.children].map(node => { const { x, y, width } = node.getBBox(); return [node.id, { x, y, w: width }]; })); }
    finally { small.remove(); }
  };
  for (let from = 0; from < markups.length; from += 50) {
    const parts = markups.slice(from, from + 50).map((markup, i) => {
      const node = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement, own = node.getAttribute('id'), mark = `kept-by-1.1.0-${i}`;
      node.setAttribute('id', mark);
      return { markup, own, mark, inner: new XMLSerializer().serializeToString(node) };
    });
    const inner = parts.map(part => part.inner).join('');
    try {
      const { elements } = await readDrawing(drawing(side(w), side(h), inner)), boxes = boxesOf((await readSVG(drawing(w, h, inner))).markup);
      for (const { markup, own, mark } of parts) {
        const { svgId, name, ...element } = elements.find(made => made.svgId === mark) ?? {};
        if (!svgId) continue;
        if (own) element.svgId = own;
        if (element.type === 'raw') element.rawInner = element.rawInner.replace(` id="${mark}"`, () => own ? ` id="${quoted(own)}"` : '');
        found.set(markup, { element, box: boxes.get(mark) });
      }
    } catch { /* These cannot be read. */ }
  }
  return found;
}
