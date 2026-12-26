// Reads an SVG file into the elements of Vector Studio. readDrawing(text) returns
//   { elements, board, defs, sheet, about, names, removed, fixed }
//
// elements  rect { x, y, w, h, rx, ry }, ellipse { x, y, w, h }, line { x, y, x2, y2 }, polygon { points, open },
//           path { points, closed, rule } as in svg-path.js, and text { str, x, y, size, font, weight, italic, anchor }.
//           They share fill, stroke, strokeW and opacity, and where the file has them fillOpacity, strokeOpacity, cap,
//           join, miter, dash, dashOffset, crisp, svgId, title, about (title and description as markup) and names (class,
//           role, labels and data attributes). fill and stroke are '#rrggbb', 'none' or 'currentColor'.
//           Everything else becomes a `raw` element that is shown and written as it was: { rawTag, rawInner, m, bbox,
//           view, needs }. rawInner is markup, m the matrix that brings it onto the artboard, bbox its place there, view
//           the part of the markup's own space that holds all of it, and needs the ids of definitions that it uses. It
//           can also have `blend`, the way it mixes with what is below, and `hidden`.
// board     { w, h, px }: px is the size of one unit in pixels where the file says so and it is not 1.
// defs      the definitions that raw elements need, as markup by id. sheet: style rules for them.
// about     the title and the description of the file, as markup. names: class, role, labels and the like of its svg element.
// removed   what the file may not hold, as in readSVG(). fixed: why elements are raw, as plain words with counts.
//
// `write(drawing, style)` turns such an answer back into the text of a file whose svg element has this style.
import { markedRules, openSVG, readSVG, withoutForbidden } from './svg.js';
import { loadProblem } from './loading.js';
import { drawingFrame } from './svg-frame.js';
import { inTurns } from './turns.js';
import { borderShapes, ellipsePoints, entersCorners, IDENTITY, mapped, mappedBox, mappedPoints, multiply, numbersIn, pathBox, pathText, readPath, rectPoints, rounded, roundedPoints, strokeBox } from './svg-path.js';

const SVG = 'http://www.w3.org/2000/svg', XLINK = 'http://www.w3.org/1999/xlink', HTML = 'http://www.w3.org/1999/xhtml';
const setOf = text => new Set(text.split(' '));
const groups = setOf('svg g a switch'), shapes = setOf('rect circle ellipse line polyline polygon path text image use');
const animations = setOf('animate animateMotion animateTransform set');
const drawn = 'rect,circle,ellipse,line,polyline,polygon,path,text,image,use';
// A browser needs milliseconds for each picture, so many raw elements are put together into this many at most.
const MOST_RAW = 100;
// A <use> is replaced by what it shows, unless that would make the file much longer: by more elements than this, or by
// more characters than this and than the file has.
const MOST_COPIES = 2000, MOST_COPIED = 100000;
const SMALLEST = 10, LARGEST = 8000; // sides of an artboard that the Studio is made for
const LONGEST = 2 ** 24; // No browser lays out a longer side.
const DIGITS = 6;
const ownGeometry = /(?:^|;)\s*(?:x|y|cx|cy|r|rx|ry|width|height|d)\s*:/;
// Whether style rules set places or sizes of shapes.
const placedIn = rules => /[{;]\s*(?:x|y|cx|cy|r|rx|ry|width|height|d)\s*:/.test(rules);
const tidy = value => Math.round(value * 1e6) / 1e6;
// Whether all numbers of an element are such that a program can draw it.
const isWhole = value => typeof value === 'number' ? isUsable(value) : !value || typeof value !== 'object' || Object.values(value).every(isWhole);
const near = (a, b, by) => Math.abs(a - b) <= by;
const quoted = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const tidyBox = box => Object.fromEntries(Object.entries(box).map(([key, value]) => [key, tidy(value)]));
// Browsers store numbers in four bytes. Larger ones are infinite there.
const isUsable = value => Number.isFinite(Math.fround(value));
// The factor of a matrix that only moves and enlarges evenly, or 0.
const evenScale = ([a, b, c, d]) => near(b, 0, a * 1e-6) && near(c, 0, a * 1e-6) && near(a, d, a * 1e-6) ? a : 0;
// The factor of a matrix that keeps all angles, or 0.
const factorOf = ([a, b, c, d]) => {
  const size = Math.hypot(a, b), by = size * 1e-6;
  return (near(a, d, by) && near(b, -c, by)) || (near(a, -d, by) && near(b, c, by)) ? size : 0;
};

const inverse = ([a, b, c, d, e, f]) => { const by = a * d - b * c; return [d / by, -b / by, -c / by, a / by, (c * f - d * e) / by, (b * e - a * f) / by]; };

const toMarkup = node => withoutForbidden(new XMLSerializer().serializeToString(node)).replace(/<[a-z](?<!<[a-z][^>]*?<[a-z])[^>]*>/gi, tag => tag.replace(/ xmlns(?::xlink)?="[^"]*"/g, ''));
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
const channelsOf = value => value.match(/^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/)?.slice(1).map(part => part && Number(part)) ?? sampled(value);
// The color and opacity of a computed value such as 'rgba(1, 2, 3, 0.5)'. Returns null for a gradient or a pattern.
function paintOf(value, root) {
  if (value.startsWith('url(')) {
    if (root.ownerDocument.getElementById(idIn(value) ?? '')) return null;
    value = value.replace(/^url\((?:"(?:\\.|[^"\\])*"|[^)]*)\)\s*/, '') || 'none'; // Without its gradient it has the color behind that.
  }
  if (value === 'none') return ['none', 1];
  if (value === PAGE_COLOR) return ['currentColor', 1];
  if (/^context/.test(value)) return null;
  const parts = channelsOf(value);
  return ['#' + parts.slice(0, 3).map(part => Math.round(Math.min(255, Math.max(0, part))).toString(16).padStart(2, '0')).join(''), Number(parts[3] ?? 1)];
}

// The size of the artboard, and the matrix that brings the space of the file onto it.
function boardOf(root, removed) {
  const window = root.ownerDocument.defaultView;
  // A side in pixels, or 0 when the file leaves it to the page that shows it.
  let isTooLong = false;
  const side = name => {
    const own = root.style[name], length = root[name].baseVal;
    let value = 0, written = 0;
    if (own && !/%|auto/.test(own)) { value = parseFloat(window.getComputedStyle(root)[name]) || 0; written = parseFloat(own); }
    else if (root.hasAttribute(name) && length.unitType !== 2) { ({ value } = length); written = parseFloat(root.getAttribute(name)); }
    if (!(Math.max(value, written || 0) >= LONGEST)) return Math.max(0, value);
    isTooLong = true;
    return 0;
  };
  const width = side('width'), height = side('height');
  if (isTooLong) removed.push('a width or height that is too large');
  const [left, top, w, h] = numbersIn(root.getAttribute('viewBox'));
  // Browsers ignore a viewBox with numbers that are too large for them.
  if (!(Math.fround(w) > 0 && Math.fround(h) > 0 && [left, top, w, h].every(isUsable))) {
    if (Math.fround(w) > 0 && Math.fround(h) > 0) removed.push('a viewBox with numbers that are too large');
    // Without any size, the artboard holds the whole drawing.
    const box = width && height ? null : root.getBBox(), reach = (value, usual) => value < LONGEST ? Math.max(usual, Math.ceil(value)) : usual;
    const size = { w: width || reach(box.x + box.width, 800), h: height || reach(box.y + box.height, 600) };
    if (Math.max(size.w, size.h) <= LARGEST) return { board: { w: rounded(size.w), h: rounded(size.h) }, m: IDENTITY, space: size };
    root.setAttribute('viewBox', `0 0 ${size.w} ${size.h}`);
    return { ...smaller({ board: size, m: IDENTITY, px: 1 }), space: size };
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
  if (board.w !== w || board.h !== h) board = shortened(board);
  return { ...smaller({ board, m, px }), space: { w, h } };
}
const shortened = ({ w, h }) => ({ w: Math.max(.01, rounded(w)), h: Math.max(.01, rounded(h)) });
// Very large and very small units, such as hundredths of a millimeter, are turned into pixels.
function smaller({ board, m, px }) {
  const longest = Math.max(board.w, board.h);
  if (longest > LARGEST || longest < SMALLEST) {
    const natural = longest * px <= LARGEST && longest * px >= SMALLEST && px !== 1;
    const by = natural ? px : 10 ** (longest > LARGEST ? -Math.ceil(Math.log10(longest / 4000)) : Math.ceil(Math.log10(100 / longest)));
    board = shortened({ w: board.w * by, h: board.h * by });
    m = multiply([by, 0, 0, by, 0, 0], m);
    // A picture below the size of one pixel would show nothing, and one that is too large neither.
    px = longest * px < 1 || longest * px >= LONGEST ? 1 : px / by;
  }
  return { board: { w: tidy(board.w), h: tidy(board.h), ...near(px, 1, 1e-3) ? {} : { px: tidy(px) } }, m };
}

// The matrix that turns the svg element around its middle, for units of `px` pixels. IDENTITY without a transform.
function turnOf(look, px) {
  const own = look.transform?.match(/^matrix\((.+)\)$/)?.[1].split(',').map(Number);
  if (!own || !(own[0] * own[3] - own[1] * own[2]) || own.join() === IDENTITY.join()) return IDENTITY;
  const [x, y] = look.transformOrigin.split(' ').map(value => parseFloat(value) / px);
  return [[1, 0, 0, 1, x, y], [...own.slice(0, 4), own[4] / px, own[5] / px], [1, 0, 0, 1, -x, -y]].reduce(multiply);
}
// CSS can turn an element with properties of their own as well, which count before its transform. They become part of it here.
function joinTransforms(root) {
  const look = root.ownerDocument.defaultView.getComputedStyle(root), [move, turn, size] = ['translate', 'rotate', 'scale'].map(name => look[name]?.replace(/^none$/, '') ?? '');
  if (!move && !turn && !size) return;
  const angle = turn.split(' ').pop(), axis = turn.slice(0, -angle.length).trim(), [dx, dy = '0px', dz = '0px'] = move.split(' '), [sx, sy = sx, sz = '1'] = size.split(' ');
  root.style.setProperty('transform', [
    move && `translate3d(${dx},${dy},${dz})`, turn && (!axis || axis === 'z' ? `rotate(${angle})` : `rotate3d(${{ x: '1 0 0', y: '0 1 0' }[axis] ?? axis} ${angle})`.replace(/ /g, ',')), size && `scale3d(${sx},${sy},${sz})`,
    look.transform === 'none' ? '' : look.transform,
  ].filter(Boolean).join(' '), 'important');
  for (const name of ['translate', 'rotate', 'scale']) root.style.setProperty(name, 'none', 'important');
}

const isSeenColor = color => sampled(color)[3] > 0;
const hasMask = (root, look) => !/^none/.test(look.mask || 'none') || /url/.test(root.getAttribute('mask') ?? '');
// Whether something cuts off or filters all of the svg element.
const hasEdge = (root, look) => look.clipPath !== 'none' || hasMask(root, look) || look.filter !== 'none';
// With round corners all of this counts for the background and the border too. A drawing that looks like that is a picture in
// an svg element with these values, because browsers know most of them only there. Returns them, and takes them from `root`.
function takenEdge(root, look) {
  if (!hasEdge(root, look)) return '';
  const values = { 'clip-path': look.clipPath, mask: look.mask, filter: look.filter, transform: look.transform };
  if (values.transform !== 'none') values['transform-origin'] = look.transformOrigin;
  const css = Object.entries(values).filter(([, value]) => value && value !== 'none').map(([name, value]) => `${name}:${value.replace(/url\("(#[^"]*)"\)/g, 'url($1)')}`).join(';');
  for (const name of Object.keys(values)) { root.removeAttribute(name); root.style.setProperty(name, 'none', 'important'); }
  root.style.removeProperty('transform-origin');
  return css;
}
const freeId = (page, name) => { let id = name; for (let i = 2; page.getElementById(id); i++) id = `${name}-${i}`; return id; };
// A drawing that is shown as a picture, as large as the artboard.
function pictureNode(page, markup, { w, h, px = 1 }, isRuled) {
  const node = page.createElementNS(SVG, 'image'), scale = px === 1 ? '' : `scale(${1 / px})`;
  for (const [key, value] of Object.entries({ width: tidy(w * px), height: tidy(h * px), transform: scale, href: 'data:image/svg+xml,' + encodeURIComponent(markup) })) if (value) node.setAttribute(key, value);
  if (isRuled) for (const [key, value] of Object.entries({ opacity: 1, transform: scale || 'none', 'clip-path': 'none', filter: 'none', mask: 'none', display: 'inline', visibility: 'visible' })) node.style.setProperty(key, value, 'important');
  return node;
}

// ---- What only each browser can draw itself
// Browsers show some things about the svg element of a file in different ways. Chromium and Firefox paint its background over
// the whole picture, wherever a transform moves it and whatever cuts it off or makes it transparent, and nothing in the drawing
// blends with it. In Safari it belongs to the svg element, and the drawing reaches over the padding. Dashes and shades of borders
// are different everywhere. A file made of shapes would be right in one of them only. So a drawing with such a thing stays
// what it is and is shown as a picture, which each browser draws in its own way. Where the drawing in it does not matter, only the rest
// becomes a picture, and where it does matter all of it.
// Returns why all of the drawing has to become a picture, in plain words, or ''. `place` is as for framed().
function wholeReason(root, look, { size, place, corners, blends }) {
  if (/^matrix3d/.test(look.transform) || (look.offsetPath ?? 'none') !== 'none') return 'transforms with depth or along a path';
  // With round corners a drawing looks as in a web page. Browsers agree there, but not on what blends with the background, nor on
  // the size of the box that a unit is for, and Safari uses the mask twice.
  const ownMask = look.mask || root.getAttribute('mask') || '', inBox = value => root.ownerDocument.getElementById(idIn(value) ?? '')?.getAttribute('clipPathUnits') === 'objectBoundingBox';
  if (corners) return inBox(look.clipPath) ? 'clipping' : /url\("?#/.test(ownMask) ? 'masks' : (isSeenColor(look.backgroundColor) || look.backgroundImage !== 'none') && blends() ? 'blending' : '';
  const px = size.board.px ?? 1, sum = names => SIDES.some(side => names.some(name => parseFloat(look[name.replace('*', side)]))), hasBorder = sum(['border*Width']);
  const hasGround = isSeenColor(look.backgroundColor) || look.backgroundImage !== 'none', isMoved = turnOf(look, px) !== IDENTITY || place.some(Boolean);
  // They count in pixels from the corner of the border. Those are also the units of the drawing when there is nothing else.
  const isSimple = !hasGround && !isMoved && px === 1 && size.m.every((value, i) => value === IDENTITY[i]) && !sum(['border*Width', 'padding*']);
  if (look.clipPath !== 'none' && !(isSimple && /^url\([^)]*\)$/.test(look.clipPath) && !inBox(look.clipPath))) return 'clipping';
  if (hasMask(root, look)) return 'masks';
  if (look.filter !== 'none') return 'filters';
  if (look.visibility !== 'visible' && (hasGround || hasBorder)) return 'hidden parts';
  if (look.outlineStyle !== 'none' && parseFloat(look.outlineOffset) < 0) return 'an outline over the drawing';
  if (hasGround && look.opacity < 1) return 'transparent groups';
  return hasGround && blends() ? 'blending' : '';
}
// Whether the svg element without the drawing in it has to become a picture.
function needsFrame(look, { size, place, corners }) {
  if (corners) return false;
  const isMoved = turnOf(look, size.board.px ?? 1) !== IDENTITY, shadows = look.boxShadow === 'none' ? [] : look.boxShadow.match(/(?:\([^()]*\)|[^(),])+/g) ?? [], isInside = shadow => /\binset\b/.test(shadow);
  const isBeside = look.outlineStyle !== 'none' && parseFloat(look.outlineWidth) > 0 || !shadows.every(isInside);
  return look.backgroundImage !== 'none' || shadows.some(isInside) || isMoved && isSeenColor(look.backgroundColor) || isBeside && (isMoved || place.some(Boolean))
    || !isPlain(look);
}
// Whether the border has only lines that every browser draws alike. With round corners it is also for other programs, which show
// no border of an svg element. So with `isBroken` dashes and dots count as well, although their number is not the same everywhere.
const isPlain = (look, isBroken) => (look.borderImageSource || 'none') === 'none' && SIDES.every(side => !parseFloat(look[`border${side}Width`]) || (isBroken ? /^(?:solid|double|dashed|dotted)$/ : /^(?:solid|double)$/).test(look[`border${side}Style`]));
// A picture with nothing but the border of the svg element, round corners included, around a box of this size. A picture is only
// as large as what lies inside of the border, whatever its size is given for, so the border is made smaller in it to fit.
function borderNode(root, look, { w, h, px }, isRuled) {
  const list = make => SIDES.map(make).join(' '), other = 'rgb(1, 2, 3)', colors = SIDES.map(side => look[`border${side}Color`]), [color, priority] = [root.style.getPropertyValue('color'), root.style.getPropertyPriority('color')], own = look.color;
  // Without a color of their own, carved lines are light gray in Chromium and Safari, and not in the color of the text.
  root.style.setProperty('color', other, 'important');
  const isUnset = SIDES.map((side, i) => colors[i] !== other && look[`border${side}Color`] === other);
  root.style.removeProperty('color');
  if (color) root.style.setProperty('color', color, priority);
  const [top, right, bottom, left] = SIDES.map(side => parseFloat(look[`border${side}Width`]) || 0), wide = Math.max(1, w * px - left - right), high = Math.max(1, h * px - top - bottom), by = Math.min(wide / (w * px), high / (h * px));
  const css = { color: own, transform: `scale(${by})`, 'transform-origin': '0 0', 'border-style': list(side => look[`border${side}Style`]), 'border-width': list(side => look[`border${side}Width`]), 'border-color': list((side, i) => isUnset[i] ? 'currentcolor' : colors[i].replace(/, /g, ',')),
    'border-radius': [0, 1].map(axis => radiiOf(look, w * px, h * px).map(both => tidy(both[axis]) + 'px').join(' ')).join(' / '), ...(look.borderImageSource || 'none') !== 'none' && { 'border-image': `${look.borderImageSource} ${look.borderImageSlice} / ${look.borderImageWidth} / ${look.borderImageOutset} ${look.borderImageRepeat}` } };
  return pictureNode(root.ownerDocument, `<svg xmlns="${SVG}" width="${tidy(wide)}" height="${tidy(high)}" style="${quoted(Object.entries(css).map(([name, value]) => `${name}:${value}`).join(';'))}"/>`, { w: wide / px / by, h: high / px / by, px: px * by }, isRuled);
}
// Returns functions that write the drawing for such pictures: `all` with everything, `frame` without what is in it, and `edge`
// as a white area that is as large as what the browser shows of the drawing in it. `text` is the file, of the size `board`.
async function drawnPictures(text, { w, h, px = 1 }) {
  const source = new DOMParser().parseFromString((await readSVG(text)).markup, 'image/svg+xml').documentElement;
  // Pictures have the size in these attributes, whatever the style says.
  for (const [side, value] of [['width', w], ['height', h]]) source.setAttribute(side, tidy(value * px));
  const written = node => new XMLSerializer().serializeToString(node), empty = () => { const node = source.cloneNode(false); for (const style of source.getElementsByTagNameNS(SVG, 'style')) node.append(style.cloneNode(true)); return node; };
  const change = (node, values) => { for (const [name, value] of Object.entries(values)) node.style.setProperty(name, value, 'important'); };
  return {
    all: () => written(source),
    frame: () => written(empty()),
    edge() {
      const node = empty(), area = node.appendChild(source.ownerDocument.createElementNS(SVG, 'rect')), side = Math.max(w, h) * px;
      node.removeAttribute('viewBox');
      change(node, { background: 'none', 'border-color': 'transparent', 'border-image': 'none', outline: 'none', 'box-shadow': 'none', transform: 'none', translate: 'none', rotate: 'none', scale: 'none', margin: 0, position: 'static', opacity: 1, visibility: 'visible', 'mix-blend-mode': 'normal' });
      for (const [key, value] of Object.entries({ x: -side, y: -side, width: side * 3, height: side * 3 })) area.setAttribute(key, tidy(value));
      change(area, { fill: '#fff', stroke: 'none', transform: 'none', opacity: 1, 'fill-opacity': 1, display: 'inline', visibility: 'visible', 'clip-path': 'none', mask: 'none', filter: 'none', 'mix-blend-mode': 'normal' });
      return written(node);
    },
  };
}

// The dashes or dots of a border line, with gaps that end the line with a dash, or one that goes around with a gap, as in Chromium.
function dashes(kind, width, length, isClosed = false) {
  const [dash, gap] = kind === 'dotted' ? [width, width] : [2 * width, width];
  const ends = isClosed ? 0 : 1, count = Math.max(2, Math.floor((length + gap * ends) / (dash + gap))), [wide, narrow] = [count, count + 1].map(parts => (length - parts * dash) / (parts - ends));
  const best = narrow <= 0 || Math.abs(wide - gap) < Math.abs(narrow - gap) ? wide : narrow;
  return kind === 'dotted' ? { 'stroke-dasharray': `0 ${width + best}`, 'stroke-linecap': 'round' } : { 'stroke-dasharray': `${dash} ${best}` };
}
const CORNERS = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'];
// How round the corners of an element of w by h pixels are. Radii that do not fit beside each other all become smaller.
function radiiOf(look, w, h) {
  const radii = CORNERS.map(corner => {
    const [across, down = across] = look[`border${corner}Radius`].split(' '), both = [[across, w], [down, h]].map(([value, side]) => value.endsWith('%') ? parseFloat(value) / 100 * side : parseFloat(value));
    return both.every(Boolean) ? both : [0, 0];
  });
  const fit = Math.min(1, w / (radii[0][0] + radii[1][0]), h / (radii[1][1] + radii[2][1]), w / (radii[2][0] + radii[3][0]), h / (radii[3][1] + radii[0][1]));
  return radii.map(both => both.map(value => value * fit));
}
const SIDES = ['Top', 'Right', 'Bottom', 'Left'];
// The round corners of the svg element where it stands in a web page: its background and its border end at them, and the drawing
// ends inside of the border and the padding. (As a picture, Chromium and Firefox paint the background up to the edges.) Returns
// null without any, or { turn, ground, inner, isSheer, whole, content }: two boxes with radii as in svg-path.js on the artboard,
// before the matrix `turn` of a transform. `inner` is null where nothing of the drawing is cut off. `isSheer` says that the drawing
// and its background are transparent together. `whole` is the size { w, h } with the border and the padding, which a page has room
// for, and `content` the one inside of them.
function cornersOf(root, { board }) {
  const look = root.ownerDocument.defaultView.getComputedStyle(root), px = board.px ?? 1;
  const border = SIDES.map(side => (parseFloat(look[`border${side}Width`]) || 0) / px);
  const [top, right, bottom, left] = SIDES.map((side, i) => border[i] + (parseFloat(look['padding' + side]) || 0) / px);
  const content = look.boxSizing === 'border-box' ? { w: Math.max(0, board.w - left - right), h: Math.max(0, board.h - top - bottom) } : { w: board.w, h: board.h };
  const box = { x: 0, y: 0, w: left + content.w + right, h: top + content.h + bottom }, radii = radiiOf(look, box.w * px, box.h * px).map(both => both.map(value => value / px));
  if (!radii.some(([rx]) => rx)) return null;
  const within = radii.map(([rx, ry], i) => { const both = [rx - (i === 0 || i === 3 ? left : right), ry - (i < 2 ? top : bottom)]; return both.every(value => value > 0) ? both : [0, 0]; });
  // Below a line that hides it the background ends in the middle of that line, so that nothing of it shows at the soft outer edge.
  const isHidden = (look.borderImageSource || 'none') === 'none' && SIDES.every(side => look[`border${side}Style`] === 'solid' && sampled(look[`border${side}Color`])[3] === 1), half = border.map(width => isHidden ? width / 2 : 0);
  const ground = { box: { x: half[3], y: half[0], w: box.w - half[1] - half[3], h: box.h - half[0] - half[2] }, radii: radii.map(([rx, ry], i) => { const both = [rx - half[i === 0 || i === 3 ? 3 : 1], ry - half[i < 2 ? 0 : 2]]; return both.every(value => value > 0) ? both : [0, 0]; }) };
  return {
    turn: turnOf(look, px), ground, isSheer: look.opacity < 1 && sampled(look.backgroundColor)[3] > 0, whole: { w: box.w, h: box.h }, content,
    inner: within.some(([rx]) => rx) && !/visible/.test(root.style.overflow || root.getAttribute('overflow')) ? { box: { x: left, y: top, ...content }, radii: within } : null,
  };
}
// Such a box as an element of the Studio.
function roundShape({ box, radii }, m) {
  const [[rx, ry]] = radii;
  if (m.join() === IDENTITY.join() && radii.every(both => both[0] === rx && both[1] === ry)) return { type: 'rect', ...tidyBox(box), rx: tidy(rx), ry: tidy(ry) };
  return { type: 'path', points: mappedPoints(m, roundedPoints(box, radii), DIGITS), closed: true };
}
// Whether round corners cut off something of an element, whose other lengths are those of the artboard.
function isCut({ turn, inner }, element) {
  const { type, x, y, w, h, stroke, strokeW, fill, miter = 4, join = 'miter' } = element, isLined = stroke !== 'none' && strokeW > 0, isFilled = type !== 'line' && fill !== 'none';
  if (!isLined && !isFilled) return false;
  const back = inverse(turn), points = type === 'rect' ? rectPoints(x, y, w, h, element.rx, element.ry) : type === 'ellipse' ? ellipsePoints(x + w / 2, y + h / 2, w / 2, h / 2) : type === 'line' ? [{ x, y }, { x: element.x2, y: element.y2 }] : element.points;
  const half = isLined ? strokeW / 2 * Math.max(Math.hypot(back[0], back[1]), Math.hypot(back[2], back[3])) : 0, isSharp = join === 'miter' && (type === 'path' || type === 'polygon');
  return entersCorners(mappedPoints(back, points), type === 'path' ? element.closed : type === 'polygon' ? !element.open : type !== 'line', inner, { fill: isFilled ? element.rule ?? 'nonzero' : '', reach: half * Math.SQRT2, tips: half * (isSharp ? Math.max(miter, Math.SQRT2) : Math.SQRT2) });
}
// A background that is no plain color, and shadows inside of the svg element, as the style of a box of `w` by `h` pixels, or ''.
function groundStyle(look) {
  const shadows = (look.boxShadow.match(/(?:\([^()]*\)|[^(),])+/g) ?? []).filter(shadow => /\binset\b/.test(shadow)).join(), hasPicture = look.backgroundImage !== 'none';
  const names = hasPicture ? ['background-image', 'background-position', 'background-size', 'background-repeat'] : [];
  return [...names.map(name => `${name}:${look.getPropertyValue(name)}`), ...shadows ? [`box-shadow:${shadows}`] : []].join(';');
}
// Browsers draw the padding and the border of the svg element at the left and at the top, and move the drawing by that, without
// making the picture larger. A web page has room for them on all sides, and where `corners` make the drawing look as it does there,
// the artboard gets it too. Then the drawing becomes one part of a new root, moved and cut off at its edges, with the background
// and the border as shapes below it. A margin and a transform move all of that. Returns { root, size, holder, picture }, or null
// when there is nothing of this. With `isCounted`, something stands in the place of what moves out of it, for rules that count
// elements. `corners` is what cornersOf() returned. They cut off what is in `holder`. A new root is needed for them as well when
// the background of the svg element is one of the shapes. With `isRuled` there are rules
// that stay, which must not change the new parts. `place` is where the box of the svg element begins, in pixels. With `frame`, the
// markup of a drawing that shows everything but what is in it, this is the element `picture` in place of the shapes.
function framed(size, root, { isCounted, isRuled, corners, place, frame }) {
  const page = root.ownerDocument, look = page.defaultView.getComputedStyle(root), { board } = size, px = board.px ?? 1;
  const border = SIDES.map(side => parseFloat(look[`border${side}Width`]) / px || 0), padding = SIDES.map(side => parseFloat(look['padding' + side]) / px || 0);
  const [x, y] = [border[3] + padding[3], border[0] + padding[0]], ground = corners ? groundStyle(look) : '', content = corners?.content ?? { w: board.w, h: board.h };
  const turn = turnOf(look, px), [left, top] = corners ? [0, 0] : place.map(value => value / px), matrix = multiply([1, 0, 0, 1, left, top], turn);
  if (![...border, ...padding].some(Boolean) && !ground && !frame && !corners?.isSheer && (corners || matrix.join() === IDENTITY.join())) return null;
  const make = (name, attributes) => { const node = page.createElementNS(SVG, name); for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value); return node; };
  const isLook = name => /^(?:fill|stroke|opacity|transform|clip-path)/.test(name), plain = { opacity: 1, transform: 'none' };
  const draw = (name, attributes) => {
    const node = make(name, attributes);
    if (isRuled) for (const [key, value] of Object.entries({ ...plain, ...attributes })) if (isLook(key)) node.style.setProperty(key, value, 'important');
    return node;
  };
  const { w, h } = corners?.whole ?? { w: x + board.w + padding[1] + border[1], h: y + board.h + padding[2] + border[2] }, outer = make('svg', {});
  const hasRoom = Boolean(corners) && (w > board.w || h > board.h) && Math.max(w, h) <= LARGEST, shown = hasRoom ? { ...board, w: tidy(w), h: tidy(h) } : board;
  // Rules can name a g, but browsers draw no link that is in another one.
  const makeGroup = (name = isRuled && !root.querySelector('a') ? 'a' : 'g') => { const group = make(name, {}); if (isRuled) for (const key in plain) group.style.setProperty(key, plain[key], 'important'); return group; };
  const moved = (node, m) => { node.setAttribute('transform', `matrix(${m.join(' ')})`); if (isRuled) node.style.setProperty('transform', `matrix(${m.join()})`, 'important'); return node; };
  const outermost = makeGroup();
  let group = outermost;
  if (matrix.join() !== IDENTITY.join()) moved(group, matrix);
  if (corners?.isSheer) {
    group.setAttribute('opacity', look.opacity);
    if (isRuled) group.style.setProperty('opacity', look.opacity, 'important');
    group.append(draw('path', { d: pathText(roundedPoints(corners.ground.box, corners.ground.radii), true, DIGITS), fill: look.backgroundColor, stroke: 'none' }));
  }
  let picture = null;
  if (frame) {
    picture = outer.appendChild(pictureNode(page, frame, board, isRuled));
    for (const name of ['background-image', 'background-color']) root.style.setProperty(name, name.endsWith('image') ? 'none' : 'transparent', 'important');
  }
  if (ground) {
    // A picture of an empty box, which looks the same at every size. It lies inside of the border, as browsers place it.
    const [t, r, b, l] = border, wide = (w - l - r) * px, high = (h - t - b) * px, round = radiiOf(look, w * px, h * px).map(([rx, ry], i) => [Math.max(0, rx - (i === 0 || i === 3 ? l : r) * px), Math.max(0, ry - (i < 2 ? t : b) * px)]);
    const corner = [0, 1].map(axis => round.map(both => `${tidy(both.every(Boolean) ? both[axis] : 0)}px`).join(' ')).join(' / '), css = `${ground};border-radius:${corner}`;
    const image = group.appendChild(draw('image', { width: tidy(wide), height: tidy(high), transform: `translate(${tidy(l)} ${tidy(t)}) scale(${1 / px})`, opacity: corners.isSheer ? 1 : look.opacity }));
    image.setAttribute('href', 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="${SVG}" width="${tidy(wide)}" height="${tidy(high)}" style="${quoted(css)}"/>`));
    if (isRuled) image.style.setProperty('transform', `translate(${tidy(l)}px,${tidy(t)}px) scale(${1 / px})`, 'important');
    image.style.setProperty('clip-path', `inset(0 round ${corner})`, isRuled ? 'important' : '');
    root.style.setProperty('background-image', 'none', 'important');
  }
  const opacity = corners?.isSheer ? 1 : look.opacity, [, r, b] = border;
  if (border.some(Boolean) && !frame && !isPlain(look, true)) {
    const line = group.appendChild(borderNode(root, look, { w, h, px }, isRuled));
    if (opacity < 1) line.style.setProperty('opacity', opacity, 'important');
  } else if (border.some(Boolean) && !frame) {
    const radii = radiiOf(look, w * px, h * px).map(both => both.map(value => value / px));
    // What lies outside of the picture is left out.
    const drawn = [0, 1, 2, 3].filter(i => matrix.join() !== IDENTITY.join() || !(i === 1 && w - Math.max(r, radii[1][0], radii[2][0]) >= shown.w || i === 2 && h - Math.max(b, radii[2][1], radii[3][1]) >= shown.h));
    const colors = SIDES.map(side => look[`border${side}Color`]), kinds = SIDES.map(side => look[`border${side}Style`]), isBroken = kind => kind === 'dashed' || kind === 'dotted', [t, , , l] = border;
    const parts = borderShapes({ w, h, widths: border, kinds, colors, radii, px, drawn }), isLine = parts.length && isBroken(kinds[0]) && kinds.every(kind => kind === kinds[0]);
    const around = part => Math.floor(make(...part).getTotalLength() * px) / px; // Chromium takes whole pixels.
    if (isLine && !parts[0][2]) Object.assign(parts[0][1], dashes(kinds[0], t, around(parts[0]), true));
    else {
      const round = parts.filter(part => part[2]);
      for (const part of round) {
        const [, attributes, { side, clip }] = part;
        const id = freeId(page, `border-${SIDES[side].toLowerCase()}`);
        Object.assign(attributes, dashes(kinds[side], border[side], around(part), true), { 'clip-path': `url(#${id})` });
        const cut = group.appendChild(make('clipPath', { id })), shape = cut.appendChild(make('path', { d: clip }));
        // Rules that stay can name every element.
        if (isRuled) for (const [node, display] of [[cut, ''], [shape, 'inline']]) for (const [key, value] of Object.entries({ transform: 'none', 'clip-path': 'none', ...display && { display, visibility: 'visible' } })) node.style.setProperty(key, value, 'important');
      }
      const lines = [[0, t / 2, w, t / 2], [w - r / 2, 0, w - r / 2, h], [0, h - b / 2, w, h - b / 2], [l / 2, 0, l / 2, h]];
      for (const i of drawn) if (border[i] && isBroken(kinds[i]) && !round.some(part => part[2].side === i)) {
        const [x1, y1, x2, y2] = lines[i], dot = kinds[i] === 'dotted' ? border[i] / 2 : 0, [ax, ay] = i % 2 ? [0, dot] : [dot, 0];
        parts.push(['line', { x1: x1 + ax, y1: y1 + ay, x2: x2 - ax, y2: y2 - ay, stroke: colors[i], 'stroke-width': border[i], ...dashes(kinds[i], border[i], i % 2 ? h : w) }]);
      }
    }
    for (const [name, attributes] of parts) group.append(draw(name, { ...attributes, opacity }));
  }
  if (corners?.isSheer) { root.style.setProperty('opacity', 1, 'important'); root.style.setProperty('background-color', 'transparent', 'important'); }
  root.replaceWith(outer);
  for (const part of [...root.children]) if (/^(?:title|desc|style)$/.test(part.localName)) {
    if (isCounted) part.before(make(part.localName, {}));
    outer.append(part);
  }
  outer.append(outermost);
  const holder = corners?.inner ? group.appendChild(make('switch', {})) : group;
  if (isRuled && holder !== group) for (const key in plain) holder.style.setProperty(key, plain[key], 'important');
  // Firefox cuts off an svg element in a drawing at its own round corners.
  if (corners) root.style.setProperty('border-radius', 0, 'important');
  holder.append(root);
  for (const [name, value] of Object.entries({ x, y, width: content.w, height: content.h, overflow: 'hidden' })) root.setAttribute(name, value);
  root.style.removeProperty('overflow');
  return { root: outer, size: { board: shown, m: IDENTITY, space: { w: shown.w, h: shown.h } }, holder, picture, hasRoom };
}

// Puts what a <use> shows in its place, so that it can be edited, and returns that group. Returns null when the <use>
// has to stay, and false when it shows itself, which browsers leave out. `room` counts the elements and the characters
// that may still be added, `sources` holds what each group was made from, and `originals` the elements that parts of them are
// copies of, where a <use> refers to these.
function shownUse(node, { room, sources, originals }) {
  const page = node.ownerDocument, target = page.getElementById(linkOf(node).slice(1)), style = node.getAttribute('style') ?? '';
  const within = new Set();
  for (let around = node; around; around = around.parentNode) within.add(around).add(sources.get(around)).add(originals.get(around));
  if (target && (within.has(target) || sources.has(target) && within.has(sources.get(target)))) return false;
  if (!target || ownGeometry.test(style) || /transform|translate|scale|rotate|offset/.test(style)) return null;
  if (['clip-path', 'mask', 'filter'].some(name => node.hasAttribute(name)) || target.querySelector([...animations].join())) return null;
  const parts = target.querySelectorAll('*').length + 1;
  if (parts > room.left) return null;
  if (!room.planned.has(target)) {
    // What is used once only moves. Of anything else all copies have to fit, or none is made.
    const uses = room.uses.get(linkOf(node)) ?? 1, each = uses > 1 ? toMarkup(target).length : 0, fits = each * uses <= room.length;
    if (fits) room.length -= each * uses;
    room.planned.set(target, { each, fits, left: uses });
  }
  const plan = room.planned.get(target);
  if (!plan.fits) return null;
  // Copies that hold a <use> make more of them than the file has.
  if (plan.left) plan.left--;
  else if (plan.each > room.length) return null;
  else room.length -= plan.each;
  room.left -= parts;
  const group = page.createElementNS(SVG, 'g');
  for (const { name, value } of node.attributes) if (!/^(?:x|y|width|height|href|xlink:href)$/.test(name)) group.setAttribute(name, value);
  const x = node.x.baseVal.value, y = node.y.baseVal.value;
  if (x || y) group.setAttribute('transform', `${node.getAttribute('transform') ?? ''} translate(${x} ${y})`.trim());
  let copy = target.cloneNode(true);
  // Uses in the target that already became groups count as well, and their copies too.
  const made = [...sources].filter(([group]) => target.contains(group)), before = [target, ...target.querySelectorAll('*')], after = [copy, ...copy.querySelectorAll('*')];
  before.forEach((part, i) => { if (originals.has(part) || part.id && room.uses.has('#' + part.id)) originals.set(after[i], originals.get(part) ?? part); });
  for (const [group, from] of made) {
    const same = after[before.indexOf(group)];
    if (within.has(from)) same.remove();
    else sources.set(same, from);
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
  baselineShift: 'baseline|0px', textDecorationLine: 'none', fontStretch: '100%|normal', fontVariant: 'normal', fontFeatureSettings: 'normal', fontVariationSettings: 'normal', textTransform: 'none', textShadow: 'none',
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
    const parts = [...run.childNodes].filter(part => part.nodeType === 1 ? !/^(?:title|desc|style|metadata)$/.test(part.localName) : part.data?.trim());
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
const innerBox = node => { const { x, y, width, height } = node.getBBox(); return { x, y, w: width, h: height }; };
const grown = ({ x, y, w, h }, by) => ({ x: x - by, y: y - by, w: w + by * 2, h: h + by * 2 });
// Attributes that definitions take over from the elements around them, wherever those are.
const inheritedLooks = setOf('fill fill-rule fill-opacity stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset clip-rule color color-interpolation color-interpolation-filters color-rendering direction dominant-baseline font font-family font-feature-settings font-kerning font-size font-size-adjust font-stretch font-style font-variant font-variation-settings font-weight glyph-orientation-horizontal glyph-orientation-vertical image-rendering lang letter-spacing line-height marker marker-start marker-mid marker-end paint-order shape-rendering text-anchor text-indent text-orientation text-rendering text-transform visibility white-space word-spacing writing-mode xml:lang xml:space');
// Gradients and filters draw nothing themselves, so little of that counts for them.
const inheritedColors = setOf('color color-interpolation color-interpolation-filters');
const inherited = { clipPath: inheritedLooks, mask: inheritedLooks, pattern: inheritedLooks, marker: inheritedLooks, linearGradient: inheritedColors, radialGradient: inheritedColors, filter: inheritedColors };
const notOnGroups = setOf('width height viewBox preserveAspectRatio x y version baseProfile zoomAndPan contentScriptType contentStyleType enable-background overflow systemLanguage requiredExtensions requiredFeatures');
// What names an element for style sheets, scripts and screen readers. It changes nothing in the picture.
const isName = key => /^(?:class|role|tabindex|lang|xml:lang|(?:aria|data)-[\w:.-]+)$/.test(key) && key !== 'data-link-rule';
// An empty one only holds the place of a label, for rules that ask for neighbors.
const isLabel = part => /^(?:title|desc)$/.test(part.localName) && part.childNodes.length > 0;
const namesOf = node => Object.fromEntries([...node.attributes].filter(({ name }) => isName(name)).map(({ name, value }) => [name, value]));
// Whether what is in a group only blends with what else is in it.
const isolates = look => look.isolation === 'isolate' || look.opacity < 1 || look.mixBlendMode !== 'normal' || !/^none/.test(look.mask || 'none');
// Whether that is so in some browsers only: for a clip path and a filter not in Safari, and for a transform only in Firefox.
const mayIsolate = (node, look) => ['clipPath', 'filter', 'backdropFilter', 'transform', 'translate', 'rotate', 'scale', 'perspective', 'offsetPath'].some(name => !/^none/.test(look[name] || 'none'))
  || Boolean(node.getAttribute('transform')) || look.transformStyle === 'preserve-3d' || /fixed|sticky/.test(look.position + node.style.position) || look.zIndex !== 'auto' || !/^(?:auto)?$/.test(look.willChange ?? '');
// Safari blends what is in a drawing that is used as a picture with what is below the picture.
const blendsInside = image => { const link = linkOf(image); try { return /^data:image\/svg\+xml/i.test(link) && (/^[^,]*;base64,/i.test(link) ? atob(link.slice(link.indexOf(',') + 1)) : decodeURIComponent(link)).includes('mix-blend-mode'); } catch { return false; } };

const drawnIn = node => [...node.children].filter(part => part.namespaceURI === SVG && (groups.has(part.localName) || shapes.has(part.localName)));
// Returns { mixes, blendedIn }: whether anything in a drawing can blend, and a function that finds the parts below an element
// that blend with more than what is in the element, at least in some browsers. `isCopy` is for what a <use> shows.
function blending(root, rest) {
  const page = root.ownerDocument, blended = new Map();
  const mixes = rest.includes('mix-blend-mode') || root.matches('[style*="mix-blend-mode"]') || Boolean(root.querySelector('[style*="mix-blend-mode"]')) || [...root.querySelectorAll('image')].some(blendsInside);
  const blendedIn = (node, isCopy = false) => {
    const found = [], open = mixes ? [node] : [];
    while (open.length) {
      const part = open.pop(), look = page.defaultView.getComputedStyle(part);
      if (look.display === 'none') continue;
      if (part !== node || isCopy) {
        if (look.mixBlendMode !== 'normal') found.push(part);
        if (isolates(look)) continue;
      }
      if (part.localName === 'image' && blendsInside(part)) found.push(part);
      const target = part.localName === 'use' && page.getElementById(linkOf(part).slice(1));
      if (target && !blended.has(target)) { blended.set(target, false); blended.set(target, blendedIn(target, true).length > 0); }
      if (target && blended.get(target)) found.push(part);
      open.push(...drawnIn(part));
    }
    return found;
  };
  return { mixes, blendedIn };
}

// Returns painted(node, m), which works out the box of everything that an element paints: with outlines, their ends and
// corners, arrowheads, letters that reach beyond their line, and what filters add. m brings its space to the one that the
// box is wanted in. The answer holds `content`, the box of what is in it, `whole`, the same after its own edge and its
// filter, and `box`, what its clip path leaves of that. Each is null when nothing is painted, and OPEN when nobody can
// tell how far it reaches.
const OPEN = { x: 0, y: 0, w: Infinity, h: Infinity };
const covered = (a, b) => !a ? b : !b ? a : a === OPEN || b === OPEN ? OPEN : joinedBox(a, b);
const closedBox = box => box && Object.values(box).every(isUsable) ? box : box && OPEN;
const viewportOf = node => ({ x: node.x.baseVal.value, y: node.y.baseVal.value, w: node.width.baseVal.value, h: node.height.baseVal.value });
const clipBox = node => {
  if (node.localName === 'rect') return node.rx.baseVal.value || node.ry.baseVal.value ? null : { x: node.x.baseVal.value, y: node.y.baseVal.value, w: node.width.baseVal.value, h: node.height.baseVal.value };
  if (node.localName !== 'path') return null;
  const { points } = readPath(node.getAttribute('d')), [a, b, c, d] = points;
  if (points.length !== 4 || points.some(point => point.c1 || point.move)) return null;
  const isBox = (a.x === b.x && b.y === c.y && c.x === d.x && d.y === a.y) || (a.y === b.y && b.x === c.x && c.y === d.y && d.x === a.x);
  return isBox ? { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y), w: Math.abs(a.x - c.x), h: Math.abs(a.y - c.y) } : null;
};
// Elements that are put into the drawing to ask the browser something get this style, so that no rule of the file counts for them.
const UNSTYLED = 'all:initial!important';
// The box of a clip path that is one upright rectangle in the space of the elements that it cuts, or null.
function simpleClip(look, page) {
  const clip = page.getElementById(idIn(look.clipPath) ?? '');
  if (clip?.localName !== 'clipPath') return null;
  const [shape, ...others] = clip.children;
  if (!shape || others.length || [clip, shape].some(part => ['transform', 'clip-path', 'style', 'display', 'visibility'].some(name => part.hasAttribute(name))) || clip.getAttribute('clipPathUnits') === 'objectBoundingBox') return null;
  return clipBox(shape);
}
function painter({ page, window, rest, together, space, matrixOf, innerMatrix, edgeBox, unit, isMoving }) {
  const known = new Map(), markers = new Map(), placed = placedIn(rest);
  let pen;
  const widthOf = look => parseFloat(look.strokeWidth) * (look.strokeWidth.includes('%') ? Math.hypot(space.w, space.h) / Math.SQRT2 / 100 : 1) || 0;
  // How far the corners and ends of a line can reach at most, in halves of its width.
  const mostOf = look => Math.max(Math.SQRT2, /^(?:round|bevel)$/.test(look.strokeLinejoin) ? 1 : look.strokeMiterlimit);
  // The points of a basic shape. Returns null when a style sets its place or its size.
  const pointsOf = node => {
    const name = node.localName, n = key => node[key].baseVal.value;
    if (placed || ownGeometry.test(node.getAttribute('style') ?? '')) return null;
    if (name === 'rect') return { points: n('width') > 0 && n('height') > 0 ? rectPoints(n('x'), n('y'), n('width'), n('height'), ...radii(node)) : [], closed: true };
    if (name === 'circle' || name === 'ellipse') { const [rx, ry] = name === 'circle' ? [n('r'), n('r')] : radii(node); return { points: rx > 0 && ry > 0 ? ellipsePoints(n('cx'), n('cy'), rx, ry) : [], closed: true }; }
    if (name === 'line') return { points: [{ x: n('x1'), y: n('y1') }, { x: n('x2'), y: n('y2') }], closed: false };
    if (name === 'path') return readPath(node.getAttribute('d'));
    const numbers = numbersIn(node.getAttribute('points'));
    return { points: Array.from({ length: Math.floor(numbers.length / 2) }, (_, i) => ({ x: numbers[i * 2], y: numbers[i * 2 + 1] })), closed: name === 'polygon' };
  };
  // How far shadows reach beyond the letters. Browsers list three lengths for each: to the right, down, and the blur.
  const shadowsOf = look => {
    const sizes = (look.textShadow || '').split('px').slice(0, -1).map(part => Math.abs(parseFloat(part.slice(part.lastIndexOf(' ') + 1))));
    return Math.max(0, ...sizes.filter((_, i) => i % 3 === 0).map((right, i) => Math.max(right, sizes[i * 3 + 1]) + sizes[i * 3 + 2] * 1.5));
  };
  // How far letters reach beyond the box that browsers report for a text.
  const overhang = node => {
    pen ??= page.createElementNS(HTML, 'canvas').getContext('2d');
    let most = 0;
    for (const part of [node, ...node.querySelectorAll('*')]) {
      const words = [...part.childNodes].map(child => child.nodeType === 1 ? '' : child.data).join('').trim(), look = window.getComputedStyle(part);
      if (!words) continue;
      pen.font = `${look.fontStyle} ${look.fontWeight} 100px ${look.fontFamily}`;
      const { width, actualBoundingBoxLeft: left, actualBoundingBoxRight: right, actualBoundingBoxAscent: up, actualBoundingBoxDescent: down, fontBoundingBoxAscent: top, fontBoundingBoxDescent: bottom } = pen.measureText(words);
      most = Math.max(most, Math.max(0, left, right - width, up - top, down - bottom) / 100 * parseFloat(look.fontSize) + shadowsOf(look));
    }
    return most;
  };
  // How far a marker reaches from its point, for a line of the width 1.
  const markerReach = (marker, width) => {
    if (!markers.has(marker)) {
      const view = marker.viewBox.baseVal, hasView = marker.hasAttribute('viewBox') && view?.width > 0 && view.height > 0;
      const w = marker.markerWidth.baseVal.value, h = marker.markerHeight.baseVal.value, { align, meetOrSlice } = marker.preserveAspectRatio.baseVal;
      let across = hasView ? w / view.width : 1, down = hasView ? h / view.height : 1;
      if (align !== 1) across = down = meetOrSlice === 2 ? Math.max(across, down) : Math.min(across, down);
      let box = null, reach = 0;
      if (w > 0 && h > 0) {
        markers.set(marker, 0); // Browsers draw no markers in markers.
        for (const part of marker.children) if (groups.has(part.localName) || shapes.has(part.localName)) box = covered(box, painted(part, innerMatrix(part, IDENTITY, true), true).box);
        if (window.getComputedStyle(marker).overflowX !== 'visible') {
          const aside = hasView ? Math.max(0, w / across - view.width) : 0, above = hasView ? Math.max(0, h / down - view.height) : 0;
          const shown = hasView ? { x: view.x - aside, y: view.y - above, w: view.width + aside * 2, h: view.height + above * 2 } : { x: 0, y: 0, w, h };
          box = box === OPEN ? shown : box && sharedBox(box, shown);
        }
        const x = marker.refX.baseVal.value, y = marker.refY.baseVal.value;
        reach = !box ? 0 : box === OPEN ? Infinity : Math.max(...[box.x, box.x + box.w].flatMap(right => [box.y, box.y + box.h].map(bottom => Math.hypot((right - x) * across, (bottom - y) * down))));
      }
      markers.set(marker, reach);
    }
    return markers.get(marker) * (marker.markerUnits.baseVal === 1 ? 1 : width);
  };
  const markersOf = look => ['markerStart', 'markerMid', 'markerEnd'].map(name => { const marker = page.getElementById(idIn(look[name] ?? '') ?? ''); return marker?.localName === 'marker' ? marker : null; });
  // How far what a <use> shows can reach beyond its shapes. Lines can be those of the <use> or their own.
  const useReach = (target, own, node, scale, seen) => {
    if (seen.has(target) || seen.size > 20) return 0;
    // Without its neighbors it can match rules for lines that it does not match in its place.
    if (together.has(target.parentNode)) return Infinity;
    seen.add(target);
    let most = 0;
    const scales = new Map([[target.parentNode, scale]]);
    for (const part of [target, ...target.querySelectorAll('*')]) {
      let by = scales.get(part.parentNode);
      if (/transform|translate|scale|rotate/.test(part.getAttribute('style') ?? '')) return Infinity;
      const m = part.transform?.baseVal.consolidate?.()?.matrix;
      if (m) by *= Math.hypot(m.a, m.b, m.c, m.d);
      if (/^(?:symbol|svg)$/.test(part.localName) && part.hasAttribute('viewBox')) {
        const view = part.viewBox.baseVal, side = (key, whole) => part === target && node.hasAttribute(key) ? node[key].baseVal.value : part.hasAttribute(key) && part[key] ? part[key].baseVal.value : whole;
        if (view.width > 0 && view.height > 0) by *= Math.max(side('width', space.w) / view.width, side('height', space.h) / view.height);
      }
      scales.set(part, by);
      if (!shapes.has(part.localName)) continue;
      const look = window.getComputedStyle(part), looks = [look, own], width = Math.max(...looks.map(widthOf));
      if (look.filter !== 'none') return Infinity;
      if (looks.some(({ stroke }) => stroke !== 'none')) most = Math.max(most, width / 2 * (/^(?:rect|circle|ellipse|line)$/.test(part.localName) ? Math.SQRT2 : Math.max(...looks.map(mostOf))) * by);
      if (/^(?:line|path|poly)/.test(part.localName)) for (const marker of looks.flatMap(markersOf)) if (marker) most = Math.max(most, markerReach(marker, width) * by);
      if (part.localName === 'text') most = Math.max(most, overhang(part) * by);
      const next = part.localName === 'use' && page.getElementById(linkOf(part).slice(1));
      if (next) most = Math.max(most, useReach(next, look, part, by, seen));
    }
    return most;
  };
  const shapeBox = (node, m, look, inside) => {
    const name = node.localName, isLined = look.stroke !== 'none' && widthOf(look) > 0, width = widthOf(look), factor = factorOf(m), isFixed = look.vectorEffect !== 'none';
    if (name === 'image') return mappedBox(m, innerBox(node));
    if (name === 'use') {
      const target = page.getElementById(linkOf(node).slice(1)), reach = target ? useReach(target, look, node, 1, new Set()) : 0;
      return !target ? null : reach < Infinity ? mappedBox(m, grown(innerBox(node), reach)) : OPEN;
    }
    if (name === 'text') return node.textContent.trim() ? mappedBox(m, grown(innerBox(node), overhang(node) + (isLined ? width / 2 * mostOf(look) : 0))) : null;
    const shape = pointsOf(node), most = isLined ? width / 2 * mostOf(look) : 0;
    let box;
    if (!shape) box = mappedBox(m, grown(innerBox(node), most));
    else if (!shape.points.length) return null;
    else if (!isLined) box = pathBox(mappedPoints(m, shape.points), shape.closed);
    else {
      const line = { cap: look.strokeLinecap, join: look.strokeLinejoin, miter: Number(look.strokeMiterlimit), dashed: look.strokeDasharray !== 'none' };
      box = isFixed || factor ? strokeBox(mappedPoints(m, shape.points), shape.closed, width * (isFixed ? unit : factor), line) : mappedBox(m, strokeBox(shape.points, shape.closed, width, line));
    }
    if (inside || !/^(?:line|path|poly)/.test(name)) return box;
    const ends = markersOf(look), points = shape?.points;
    if (ends.some(Boolean) && !points) return OPEN;
    const at = [[points?.[0]], points, [points?.at(-1), points?.[0]]];
    ends.forEach((marker, i) => {
      if (!marker) return;
      const reach = markerReach(marker, width);
      box = reach < Infinity ? covered(box, mappedBox(m, grown(pathBox(at[i].map(({ x, y }, j) => ({ x, y, move: j > 0 })), false), reach))) : OPEN;
    });
    return box;
  };
  // Where a filter can paint. Those that only change colors stay where they are.
  const filterBox = (node, m, look, box) => {
    const name = look.filter.match(/^url\([^)]*\)$/) && idIn(look.filter);
    if (!name) return /^(?:(?:brightness|contrast|grayscale|hue-rotate|invert|opacity|saturate|sepia)\([^)]*\)\s*)+$/.test(look.filter) ? box : OPEN;
    const filter = page.getElementById(name);
    if (filter?.localName !== 'filter') return box;
    if (linkOf(filter)) return OPEN;
    const sides = ['x', 'y', 'width', 'height'].map(key => filter[key].baseVal);
    if (filter.filterUnits.baseVal === 1) { const [x, y, w, h] = sides.map(({ value }) => value); return edgeBox(node, m, look, { x, y, w, h }); }
    const [x, y, w, h] = sides.map(({ unitType, value, valueInSpecifiedUnits }) => unitType === 2 ? valueInSpecifiedUnits / 100 : value), own = innerBox(node);
    return mappedBox(m, { x: own.x + x * own.w, y: own.y + y * own.h, w: w * own.w, h: h * own.h });
  };
  // Parts come before their group on the list. Files with thousands of nested groups exist, so it does not call itself.
  function painted(top, matrix, isInside = false) {
    const open = [{ node: top, m: matrix }], boxes = isInside ? new Map() : known;
    const all = box => ({ content: box, whole: box, box });
    if (!matrix && !boxes.has(top)) return all(OPEN); // It is in something that moves.
    while (open.length) {
      const last = open.at(-1), { node, m } = last;
      if (boxes.has(node)) { open.pop(); continue; }
      const look = window.getComputedStyle(node), holds = groups.has(node.localName);
      if (isMoving(node, look)) { boxes.set(node, all(OPEN)); continue; }
      if (look.display === 'none') { boxes.set(node, all(null)); continue; }
      if (isInside && (node.localName === 'svg' || node.hasAttribute('transform-origin') || /transform|translate|scale|rotate/.test(node.getAttribute('style') ?? ''))) { boxes.set(node, all(OPEN)); continue; }
      if (holds && !last.parts) {
        last.parts = [...node.children].filter(part => part.namespaceURI === SVG && (groups.has(part.localName) || shapes.has(part.localName)));
        for (const part of last.parts) if (!boxes.has(part)) open.push({ node: part, m: innerMatrix(part, m, isInside) });
        continue;
      }
      open.pop();
      const cut = (box, area) => box === OPEN ? area : box && sharedBox(box, area);
      const content = holds ? last.parts.map(part => boxes.get(part).box).reduce(covered, null) : look.visibility === 'visible' ? closedBox(shapeBox(node, m, look, isInside)) : null;
      let whole = content;
      if (node.localName === 'svg' && node.parentNode.nodeType === 1 && look.overflowX !== 'visible') whole = cut(whole, mappedBox(matrixOf(node.parentNode), viewportOf(node)));
      if (whole && look.filter !== 'none') whole = closedBox(filterBox(node, m, look, whole));
      const clip = simpleClip(look, page);
      boxes.set(node, { content, whole, box: clip ? cut(whole, edgeBox(node, m, look, clip)) : whole });
    }
    return boxes.get(top);
  }
  return painted;
}

// `paper` is the svg element of the file, which is not the root when framed() has made another. `corners` is what cornersOf()
// returned, with the `node` that the clip path `id` stands at, and with that clip path as `markup`.
// `picture` is the element that framed() has put in place of the background and the border, and `edge` says how the drawing in a
// padding is cut off, as { markup, box }: the picture of drawnPictures(), and how far it can reach. When that picture would not be
// enough, this returns null, and the whole drawing has to become one. `outside` is what takenEdge() returned: a hidden element
// with it keeps the definitions that it needs.
function* drawingSteps({ root, paper, removed, fonts, rest, changing, disputed, together, corners, picture, edge, outside, board, m: base, space, length }) {
  const page = root.ownerDocument, window = page.defaultView, isOuter = node => node === root || node === paper;
  const back = root.getScreenCTM().inverse();
  const trial = (name, attributes = {}, style = '') => {
    const part = page.createElementNS(SVG, name);
    for (const [key, value] of Object.entries({ ...attributes, style: [UNSTYLED, style].join(';') })) part.setAttribute(key, value);
    return part;
  };
  // The matrix for what is in an inner svg element. Firefox leaves its x, y and viewBox out and has to be asked about a part.
  const innerCTM = picture => {
    const part = picture.appendChild(trial('g'));
    try { return part.getScreenCTM(); } finally { part.remove(); }
  };
  let isOutside;
  const asksOutside = () => {
    if (isOutside === undefined) {
      const picture = root.appendChild(trial('svg', { x: 1, width: 1, height: 1 }, 'x:1px!important;width:1px!important;height:1px!important'));
      isOutside = Math.abs(picture.getScreenCTM()?.e - innerCTM(picture)?.e) > 1e-9;
      picture.remove();
    }
    return isOutside;
  };
  const inDrawing = matrix => { const { a, b, c, d, e, f } = back.multiply(matrix); return [a, b, c, d, e, f]; };
  const isInner = node => node.localName === 'svg' && node !== root;
  const matrixOf = node => inDrawing(isInner(node) && asksOutside() ? innerCTM(node) : node.getScreenCTM());
  // Where a box lies that a clip path or a filter of an element names, when m brings the space of the element to the one
  // that is wanted.
  const edgeBox = (node, m, look, box) => {
    // Firefox does not enlarge it by the viewBox of an inner svg element.
    if (isInner(node) && asksOutside()) {
      const own = matrixOf(node);
      if (own[0] * own[3] - own[1] * own[2]) return mappedBox([m, inverse(own), inDrawing(node.getScreenCTM()), [1, 0, 0, 1, node.x.baseVal.value, node.y.baseVal.value]].reduce(multiply), box);
    }
    if (node.localName !== 'use') return mappedBox(m, box);
    // The x and the y of a <use> move it as well. Safari leaves out those that a style sets, so then the answer holds both places.
    const own = ['x', 'y'].map(side => node[side].baseVal.value), places = [own], styled = [look.x, look.y];
    if (styled.every(value => /^-?[\d.]+(?:e[-+]?\d+)?px$/.test(value))) places.push(styled.map(parseFloat));
    // The browser works out percentages and sums, which takes it a while for a drawing with many parts.
    else if (placedIn(rest) || ownGeometry.test(node.getAttribute('style') ?? '')) {
      const part = trial('rect', {}, `x:${look.x}!important;y:${look.y}!important;width:1px!important;height:1px!important`);
      node.after(part);
      const { x, y } = part.getBBox();
      part.remove();
      places.push([x, y]);
    }
    return places.map(place => mappedBox(multiply(m, [1, 0, 0, 1, ...place]), box)).reduce(joinedBox);
  };
  // Browsers need longer for getScreenCTM() the deeper an element lies, so plain transforms are added up here.
  const innerMatrix = (node, outer, isPlain) => {
    if (!isPlain && (node.localName === 'svg' || ['style', 'transform-origin', 'transform-box'].some(name => node.hasAttribute(name)))) return matrixOf(node);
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
  const uses = new Map();
  for (const node of root.getElementsByTagNameNS(SVG, 'use')) uses.set(linkOf(node), (uses.get(linkOf(node)) ?? 0) + 1);
  const copies = { room: { left: rest ? 0 : MOST_COPIES, length: Math.max(MOST_COPIED, length), uses, planned: new Map() }, sources: new Map(), originals: new WeakMap() }, idle = new Set();
  // Lines of a fixed width have it in pixels, and not in the units of the file.
  const painted = painter({
    page, window, rest, together, space, matrixOf, innerMatrix, edgeBox, unit: 1 / Math.min(1, (board.px ?? 1) * Math.hypot(base[0], base[1])),
    isMoving: (node, look) => changing.has(node) || animated.has(node) || (look.animationName ?? 'none') !== 'none',
  });

  // Whether a clip path or the edge of an inner picture cuts nothing off that the artboard would show.
  const isIdle = (area, m, inside) => {
    if (Math.abs(m[1]) + Math.abs(m[2]) > 1e-9 && Math.abs(m[0]) + Math.abs(m[3]) > 1e-9) return false;
    if (contains(area, seen, near0)) return true;
    const own = inside();
    return !own || own !== OPEN && contains(area, own, near0);
  };
  const cutsNothing = (node, look, m) => {
    if (!look.clipPath.startsWith('url(')) return false;
    if (!page.getElementById(idIn(look.clipPath) ?? '')) return Boolean(idle.add(node)); // Browsers ignore a clip path that is not there.
    const box = simpleClip(look, page);
    return Boolean(box && isIdle(edgeBox(node, m, look, box), m, () => painted(node, m).whole) && idle.add(node));
  };
  const touches = (a, b) => a === OPEN || b === OPEN || Boolean(a && b) && Object.values(sharedBox(a, b)).slice(2).every(side => side > near0);
  // Whether parts of a group cover each other, so that the opacity of the group is not that of each part. What a <use>
  // shows is looked at in its place, and the <use> comes back when the group stays together. That is work for nothing, so
  // after many elements a <use> of several shapes counts as covered.
  let spare = MOST_COPIES * 5;
  const overlap = (node, m) => {
    const boxes = [], open = [{ node, m, stays: !uses.size }], shown = [];
    let trial = null;
    painted(node, m); // This finds the boxes of all that is in it as well.
    const isOver = () => {
      while (open.length) {
        const { node: around, m: outer, stays } = open.pop();
        for (let part of drawnIn(around)) {
          const look = window.getComputedStyle(part), isPart = !groups.has(part.localName) && part.localName !== 'use';
          let own = stays || isPart || look.display === 'none' ? null : innerMatrix(part, outer);
          const isKept = !own || Boolean(reasonFor(part, look, own)), isFiltered = look.filter !== 'none'; // `look` is empty once the part is gone.
          if (!isKept && part.localName === 'use' && groups.has(page.getElementById(linkOf(part).slice(1))?.localName.replace(/^(?:symbol|use)$/, 'g'))) {
            if (spare <= 0) return true;
            trial ??= { room: { ...copies.room, planned: new Map([...copies.room.planned].map(([target, plan]) => [target, { ...plan }])) }, sources: new Map(copies.sources), originals: copies.originals };
            const group = shownUse(part, trial);
            if (group === false) continue;
            if (group) {
              shown.push([part, group]);
              painted(group, own = innerMatrix(group, outer));
              part = group;
            }
          }
          if (groups.has(part.localName) && !isFiltered) open.push({ node: part, m: own, stays: isKept });
          else boxes.push(painted(part).box);
          if (boxes.length > 150) return true;
        }
      }
      return boxes.some((a, i) => boxes.some((b, j) => j > i && touches(a, b)));
    };
    const isTogether = isOver();
    if (isTogether) {
      for (const [use, group] of shown.reverse()) group.replaceWith(use);
      if (trial) spare -= copies.room.left - trial.room.left;
    } else if (trial) Object.assign(copies, trial);
    return isTogether;
  };
  const { mixes, blendedIn } = blending(root, rest);
  // The reason why an element with all that is in it has to stay as it is.
  const reasonFor = (node, look, m) => {
    if (together.has(node)) return 'style rules that look at neighbors';
    if (disputed.has(node)) return 'style rules that browsers read in different ways';
    if (changing.has(node)) return 'style rules for some screens or for the pointer';
    if (animated.has(node) || (look.animationName ?? 'none') !== 'none') return 'animations';
    if (look.clipPath !== 'none' && node !== corners?.node && !cutsNothing(node, look, m)) return 'clipping';
    if (!/^none/.test(look.mask || 'none') || node.hasAttribute('mask') && node.getAttribute('mask') !== 'none') return 'masks';
    if (look.filter !== 'none') return 'filters';
    if (look.mixBlendMode !== 'normal' && !isOuter(node)) return 'blending';
    if (node.parentNode.localName !== 'switch' && (node.hasAttribute('systemLanguage') || node.hasAttribute('requiredExtensions'))) return 'language choices';
    return '';
  };

  const background = paintOf(window.getComputedStyle(paper).backgroundColor, root), hasBackground = background?.[1] > 0;
  let items = [];
  const named = [];
  const unseen = new Set();
  // Whether parts of an element that blend with others lie above something that is not in the element.
  const mixesBelow = (parts, node, m) => {
    if (!parts.length || hasBackground) return parts.length > 0;
    const below = items.filter(({ hidden }) => !hidden);
    if (parts.length * below.length > 20000) return true;
    painted(node, m);
    return parts.some(part => below.some(item => touches(painted(part).box, painted(item.node, item.m).box)));
  };
  // An element where the round corners of the svg element leave it whole. One that covers all that is inside of them becomes a shape
  // with these corners. Returns null for any other, which has to stay with the clip path.
  const cornered = (made, node, m) => {
    if (!corners?.node?.contains(node)) return made;
    if (made.type === 'text') {
      const { box } = painted(node, m), { x, y, w, h } = box ? mappedBox(base, box) : { x: 0, y: 0, w: 0, h: 0 };
      return box !== OPEN && !isCut(corners, { type: 'rect', x, y, w, h, fill: '#000000', stroke: 'none' }) ? made : null;
    }
    if (!isCut(corners, made)) return made;
    const { type, x, y, w, h, ...style } = made, shown = mappedBox(corners.turn, corners.inner.box);
    return type === 'rect' && !style.rx && (style.stroke === 'none' || !style.strokeW) && contains({ x, y, w, h }, shown, Math.max(shown.w, shown.h) * 1e-4) ? { ...style, ...roundShape(corners.inner, corners.turn) } : null;
  };
  const open = [{ node: root, m: IDENTITY, opacity: 1 }];
  while (open.length) {
    yield;
    const { node, m: outer, opacity: above } = open.pop(), name = node.localName;
    if (node.namespaceURI !== SVG || !groups.has(name) && !shapes.has(name)) continue;
    const look = window.getComputedStyle(node), holds = groups.has(name);
    const hides = look.display === 'none' || look.visibility !== 'visible' && !(holds && node.querySelector('[visibility],[style*="visibility"]'));
    if (hides) {
      if (node.matches(drawn) || node.querySelector(drawn)) { items.push({ node, hidden: true, reason: 'hidden parts' }); unseen.add(node); }
      continue;
    }
    const m = node === root ? outer : innerMatrix(node, outer);
    const opacity = above * look.opacity;
    let reason = reasonFor(node, look, m);
    // The group that would stand in its place keeps things apart in Firefox, which a <use> does not.
    if (name === 'use' && !reason && mixesBelow(blendedIn(node), node, m)) reason = 'blending';
    const group = name === 'use' && !reason ? shownUse(node, copies) : null;
    if (group === false) continue;
    if (group) { open.push({ node: group, m: outer, opacity: above }); continue; }
    // What stays as it is and holds a part that blends with what is below cannot be a picture of its own.
    const stay = () => items.push({ node, m, reason, blend: isOuter(node) ? 'normal' : look.mixBlendMode, isThrough: node !== root && !isolates(look) && mixesBelow(blendedIn(node), node, m) });
    if (!holds) {
      const made = reason || (name === 'text' ? textFrom : shapeFrom)(node, look, multiply(base, m), { root, window, opacity, embedded });
      if (made && typeof made === 'object' && isWhole(made)) {
        const element = cornered(made, node, m);
        if (element) items.push({ node, m, element }); else { reason = 'clipping'; stay(); }
      }
      else if (made) { reason = typeof made === 'object' ? 'numbers that are too large' : made; stay(); }
      continue;
    }
    // A group that keeps its parts apart from what is below has to stay together when some of them blend. Where nothing is
    // below them, it makes no difference: Illustrator writes such a group around everything. If only some browsers keep them
    // apart, what is below stays with it, so that each shows it in its own way.
    if (mixes && !reason && (node === root || isolates(look) || mayIsolate(node, look))) {
      const mixed = blendedIn(node);
      if (mixed.length && (look.opacity < 1 || mixesBelow(mixed, node, m))) reason = 'blending';
    }
    if (!reason && look.opacity < 1 && overlap(node, m)) reason = 'transparent groups';
    if (!reason && name === 'svg' && node !== root && look.overflowX !== 'visible') {
      const box = viewportOf(node);
      if (!(box.w > 0 && box.h > 0)) continue;
      if (!isIdle(mappedBox(outer, box), outer, () => painted(node, m).content)) {
        reason = 'clipping';
        if (edge && node === paper) {
          if (!edge.markup) return null;
          const id = freeId(page, 'edge'), { x, y, w, h } = edge.box, area = { x: 0, y: 0, width: x + w, height: y + h }, mask = page.createElementNS(SVG, 'mask'), holder = page.createElementNS(SVG, 'g');
          for (const [key, value] of Object.entries({ id, maskUnits: 'userSpaceOnUse', ...area })) mask.setAttribute(key, value);
          mask.append(pictureNode(page, edge.markup, board, true));
          holder.setAttribute('mask', `url(#${id})`);
          if (rest) for (const part of [mask, holder]) for (const [key, value] of Object.entries({ opacity: 1, transform: 'none', 'clip-path': 'none', filter: 'none', mask: part === mask ? 'none' : `url("#${id}")` })) part.style.setProperty(key, value, 'important');
          root.append(mask);
          node.replaceWith(holder);
          holder.append(node);
          node.setAttribute('overflow', 'visible');
          if (rest) node.style.setProperty('overflow', 'visible', 'important');
          items.push({ node, m, reason, blend: 'normal', reach: mappedBox(outer, edge.box) });
          continue;
        }
      }
    }
    let parts = [...node.children];
    if (name === 'switch') {
      if (parts.some(part => part.hasAttribute('systemLanguage'))) reason ||= 'language choices';
      parts = parts.filter(part => !part.hasAttribute('requiredExtensions') && (groups.has(part.localName) || shapes.has(part.localName))).slice(0, 1);
    }
    if (reason) { stay(); continue; }
    // An id that is only there for a <use> names nothing.
    if (!isOuter(node) && (node.id && !uses.has('#' + node.id) || Object.keys(namesOf(node)).length || parts.some(isLabel))) named.push(node);
    for (const part of parts.reverse()) open.push({ node: part, m, opacity });
  }
  const upTo = items.findLastIndex(({ isThrough }) => isThrough) + 1;

  const fixed = new Map();
  items.forEach(({ element, reason }, i) => { if (!element || i < upTo) fixed.set(reason ?? 'blending', (fixed.get(reason ?? 'blending') ?? 0) + 1); });
  if (upTo > 1) items.splice(0, upTo, { nodes: items.slice(0, upTo).map(({ node }) => node), reason: 'blending' });
  items = bunches(items);

  // Definitions, with the values that they take from the elements around them.
  const defs = {}, sheetIds = idsIn(rest);
  let sheet = [fonts, rest].filter(Boolean).join('\n');
  const inPercent = /="[^"]*\d%[\s",;)]/, frameOf = inner => `<svg width="${tidy(space.w)}" height="${tidy(space.h)}" overflow="visible">${inner}</svg>`;
  // Rules about neighbors, as :only-child is one, do not find them around a definition that stands alone. So its elements say
  // which of these rules they match in the drawing.
  let ruled = null, mark = 'data-near-rule';
  const markNeighbors = (node, copy) => {
    if (!ruled) {
      while (rest.includes(mark)) mark += '-2';
      ruled = markedRules(rest, page, mark);
      if (ruled.marks) sheet = [fonts, ruled.css].filter(Boolean).join('\n');
    }
    if (!ruled.marks) return;
    const copies = [copy, ...copy.querySelectorAll('*')];
    [node, ...node.querySelectorAll('*')].forEach((part, i) => copies[i].setAttribute(mark, ruled.marks.get(part)?.join(' ') ?? ''));
  };
  const definition = node => {
    const copy = node.cloneNode(true), looks = inherited[node.localName];
    if (looks) for (let around = node.parentNode; around && around !== page; around = around.parentNode) {
      const isMissing = name => (looks.has(name) || name.startsWith('--')) && !copy.hasAttribute(name) && !copy.style.getPropertyValue(name);
      for (const name of [...around.style ?? []]) if (isMissing(name)) copy.style.setProperty(name, around.style.getPropertyValue(name));
      for (const { name, value, namespaceURI } of around.attributes) if (isMissing(name)) copy.setAttributeNS(namespaceURI, name, value);
    }
    if (looks === inheritedColors && !/currentcolor/i.test(copy.outerHTML)) copy.removeAttribute('color');
    if (rest) markNeighbors(node, copy);
    let markup = toMarkup(copy);
    // Rules can ask for the elements around a definition. An id that a <use> looks for has to stay the only one.
    if (rest) for (let around = node.parentNode; around && around !== root; around = around.parentNode) {
      const id = around.id && !uses.has('#' + around.id) && isAsked('id', around.id) ? { id: around.id } : {};
      const names = Object.entries({ ...id, ...namesOf(around) }).map(([name, value]) => ` ${name}="${quoted(value)}"`).join(''), name = around.localName;
      if (names || groups.has(name) || new RegExp(`(?<![\\w-])${name}(?![\\w-])`, 'i').test(rest)) markup = `<${name}${names}>${markup}</${name}>`;
    }
    return isMeasured(node) || rest && groups.has(node.localName) && [...node.querySelectorAll(Object.keys(usualSides).join())].some(isMeasured) ? frameOf(markup) : markup;
  };
  // An inner picture without a width or a height is as large as the one around it. A <use> can give a size to what it shows.
  const isUnsized = (node, shown) => ['width', 'height'].some(side => [node, shown].every(part => !part?.hasAttribute(side) || /auto/.test(part.getAttribute(side))));
  const holdsUnsized = node => [node, ...node.querySelectorAll('svg,use')].some(part => {
    if (part === root || part === paper) return false;
    if (part.localName === 'svg') return isUnsized(part);
    const shown = part.localName === 'use' && page.getElementById(linkOf(part).slice(1));
    return Boolean(shown) && /^(?:symbol|svg)$/.test(shown.localName) && isUnsized(part, shown);
  });
  const isInUnsized = node => { for (let outer = node.parentNode; outer && !isOuter(outer); outer = outer.parentNode) if (outer.localName === 'svg' && isUnsized(outer)) return true; return false; };
  const isRelative = node => inPercent.test(node.outerHTML) || holdsUnsized(node);
  // Whether a definition has lengths that are parts of the picture that it was made for, in percent or by being absent.
  const usualSides = { linearGradient: ['x2'], radialGradient: ['cx', 'cy', 'r'], mask: ['x', 'y', 'width', 'height'], filter: ['x', 'y', 'width', 'height'] };
  const isMeasured = node => {
    const name = node.localName, sides = usualSides[name];
    if (!sides) return /^(?:clipPath|pattern|marker)$/.test(name) && isRelative(node);
    if ((name === 'mask' || name === 'filter') && (inPercent.test(node.innerHTML) || holdsUnsized(node))) return true;
    // A gradient or a filter can take these values from another one.
    const own = {};
    for (let part = node, i = 0; part?.localName && i < 20; part = page.getElementById(linkOf(part).slice(1)), i++) for (const { name: key, value } of part.attributes) own[key] ??= value;
    return Object.entries(own).some(([key, value]) => key === name.replace('linearG', 'g').replace('radialG', 'g') + 'Units' && value === 'userSpaceOnUse')
      && (sides.some(key => !own[key]) || Object.entries(own).some(([key, value]) => /^(?:x|y|x1|x2|y1|y2|cx|cy|r|fx|fy|fr|width|height)$/.test(key) && value.includes('%')));
  };
  // Whether what uses a definition needs the size of the picture for it.
  const measured = new Map();
  const needsFrame = id => {
    if (id === corners?.id) return false;
    if (!measured.has(id)) { const node = page.getElementById(id), name = node.localName; measured.set(id, isMeasured(node) || (groups.has(name) || shapes.has(name) || name === 'symbol') && isRelative(node)); }
    return measured.get(id);
  };
  const needsOf = markup => {
    const needs = new Set(), look = [...idsIn(markup), ...sheetIds];
    for (let id; (id = look.pop()) !== undefined;) {
      if (needs.has(id)) continue;
      const node = page.getElementById(id);
      if (id === corners?.id) { needs.add(id); defs[id] = corners.markup; }
      if (!node) continue;
      needs.add(id);
      if (!Object.hasOwn(defs, id)) defs[id] = definition(node);
      look.push(...idsIn(defs[id]));
      // Rules for a group that a <use> looks for reach a definition only in that group.
      if (rest) for (let around = node.parentNode; around && around !== root; around = around.parentNode) if (around.id && uses.has('#' + around.id) && isAsked('id', around.id)) look.push(around.id);
    }
    return [...needs];
  };
  // Names stay on the groups around a part only when a rule asks for them, because each part gets a copy of these groups.
  const isAsked = (key, value) => key === 'id' ? rest.includes('#' + CSS.escape(value)) || /\[\s*id\b/.test(rest) : key === 'class' || rest.includes(key);
  const openTag = node => {
    const isFrame = node === root && rest, name = isFrame ? 'svg' : node === root || /^(?:switch|a)$/.test(node.localName) && !rest ? 'g' : node.localName, copy = page.createElementNS(SVG, name);
    for (const { name: key, value } of node.attributes) {
      if (/^xmlns|^(?:href|xlink:href)$/.test(key) || (key === 'id' || isName(key)) && !(rest && isAsked(key, value))) continue;
      if (key === 'clip-path' && idle.has(node)) continue;
      if (node !== root || !notOnGroups.has(key)) copy.setAttribute(key, value);
    }
    // What is left of a group that blends or keeps things apart does neither.
    for (const key of isOuter(node) ? ['isolation', 'mix-blend-mode'] : ['isolation']) if (copy.style.getPropertyValue(key)) copy.style.removeProperty(key);
    // What blends in there has to do it with the parts below, which Vector Studio takes from this.
    if (node === corners?.node && mixes) copy.style.setProperty('isolation', 'isolate');
    // Nothing in a drawing blends with its background or with what is outside.
    if (isFrame && isAlone) copy.style.setProperty('isolation', 'isolate');
    if (!copy.getAttribute('style')) copy.removeAttribute('style');
    if (isFrame) for (const [key, value] of Object.entries({ width: tidy(space.w), height: tidy(space.h), overflow: 'visible' })) copy.setAttribute(key, value);
    return toMarkup(copy).replace(/(?<!\s)\s*\/>$/, '>');
  };
  // Whether the whole drawing is one part, in which something blends.
  const isAlone = items[0]?.nodes[0] === root && blendedIn(root).length > 0;
  // The markup of one element with the groups around it, up to the drawing itself.
  const around = new Map();
  const shellOf = node => {
    if (!around.has(node)) {
      const [start, end] = node === root ? ['', ''] : shellOf(node.parentNode), tag = openTag(node), name = tag.match(/^<([\w:]+)/)[1];
      around.set(node, tag === '<g>' && !rest ? [start, end] : [start + tag, `</${name}>` + end]);
    }
    return around.get(node);
  };
  // Names that no part has around it are left out, and so are titles and descriptions of groups.
  const written = new Set();
  for (const { element, nodes } of items) if (!element) for (const node of nodes) for (let outer = node.parentNode; outer && !written.has(outer); outer = outer.parentNode) written.add(outer);
  if (named.some(node => !rest || !written.has(node) || [...node.children].some(isLabel) || node.id && !uses.has('#' + node.id) && !isAsked('id', node.id)
    || Object.entries(namesOf(node)).some(([key, value]) => !isAsked(key, value)))) removed.push('names and labels of groups');
  const boxOf = node => {
    const m = node === root ? IDENTITY : matrixOf(node);
    let box = innerBox(node);
    const look = window.getComputedStyle(node), clip = page.getElementById(idIn(look.clipPath) ?? '');
    if (clip?.localName === 'clipPath' && clip.children.length && clip.getAttribute('clipPathUnits') !== 'objectBoundingBox') {
      const cut = [...clip.children].map(part => { const own = part.transform?.baseVal.consolidate()?.matrix; return mappedBox(own ? [own.a, own.b, own.c, own.d, own.e, own.f] : IDENTITY, innerBox(part)); }).reduce(joinedBox);
      if (cut.w && cut.h) box = sharedBox(box, edgeBox(node, IDENTITY, look, cut));
    }
    return mappedBox(m, box);
  };
  function* rawFrom({ nodes, hidden, blend, reach = null }) {
    const content = () => [...root.children].map(part => !/^(?:title|desc|style|metadata)$/.test(part.localName) ? toMarkup(part) : together.size ? `<${part.localName}/>` : '').join('');
    // With rules, everything stands in one svg element.
    const [first, last] = rest ? shellOf(root) : ['', ''];
    let inner = first;
    for (let i = 0; i < nodes.length;) {
      const parent = nodes[i].parentNode, [start, end] = shellOf(nodes[i] === root ? root : parent);
      inner += start.slice(first.length);
      for (; i < nodes.length && nodes[i].parentNode === parent; i++) inner += nodes[i] === root ? content() : toMarkup(nodes[i]);
      inner += end.slice(0, end.length - last.length);
    }
    inner += last;
    const needs = needsOf(inner);
    // For filters, browsers measure at the element that uses them.
    if (!rest && (inPercent.test(inner) || nodes.some(node => holdsUnsized(node) || isInUnsized(node)) || needs.some(needsFrame))) inner = frameOf(inner);
    if (isAlone && !rest) inner = `<g style="isolation:isolate">${inner}</g>`;
    const raw = { type: 'raw', rawTag: nodes.length > 1 ? 'group' : nodes[0].localName, rawInner: inner, needs, m: base.map((value, i) => i < 4 ? Number(value.toPrecision(12)) : tidy(value)) };
    if (hidden) return { ...raw, hidden: true, bbox: { x: 0, y: 0, w: 0, h: 0 }, view: null };
    const seenOnes = nodes.filter(node => !unseen.has(node));
    let box = seenOnes.map(boxOf).reduce(joinedBox), whole = reach;
    if (!isWhole(box)) box = seen;
    for (const node of seenOnes) { yield; whole = covered(whole, painted(node, node === root ? IDENTITY : matrixOf(node)).box); }
    // The picture of it holds all that it paints. Where nobody can tell what that is, there is much room around it.
    let view = whole && whole !== OPEN ? joinedBox(box, whole) : box;
    if (whole === OPEN || /\bfilter\b/.test(inner)) view = joinedBox({ x: view.x - view.w, y: view.y - view.h, w: view.w * 3, h: view.h * 3 }, seen);
    const margin = Math.max(view.w, view.h) * .1 + near0 * 100;
    view = { x: view.x - margin, y: view.y - margin, w: view.w + margin * 2, h: view.h + margin * 2 };
    box = mappedBox(base, box);
    return { ...raw, ...blend && blend !== 'normal' ? { blend } : {}, bbox: tidyBox(box), view: tidyBox(view) };
  }
  const elements = [];
  if (hasBackground) elements.push({ name: 'Background', ...corners ? roundShape(corners.ground, corners.turn) : { type: 'rect', x: 0, y: 0, w: board.w, h: board.h }, fill: background[0], stroke: 'none', strokeW: 0, opacity: background[1] });
  for (const item of items) {
    yield;
    const [node] = item.nodes, element = item.element ?? (yield* rawFrom(item));
    const labels = item.nodes.length > 1 || isOuter(node) ? [] : [...node.children].filter(isLabel);
    const title = labels.find(part => part.localName === 'title')?.textContent.trim();
    const name = node === picture ? 'Background' : item.nodes.length > 1 || isOuter(node) ? '' : (title || node.id).slice(0, 60);
    if (name) element.name = name;
    if (title && element.type !== 'raw') element.title = title;
    if (element.type !== 'raw') {
      if (labels.some(part => part.localName === 'desc' || part.attributes.length)) element.about = labels.map(toMarkup).join('');
      const names = namesOf(node);
      if (Object.keys(names).length) element.names = names;
    }
    if (item.nodes.length === 1 && node.id) element.svgId = node.id;
    elements.push(element);
  }
  if (outside) { const rawInner = `<g style="${quoted(outside)}"/>`; elements.push({ type: 'raw', rawTag: 'g', rawInner, needs: needsOf(rawInner), m: IDENTITY, hidden: true, bbox: { x: 0, y: 0, w: 0, h: 0 }, view: null }); }
  return {
    elements, board, defs, sheet: Object.keys(defs).length || elements.some(element => element.type === 'raw') ? sheet : '',
    about: [...root.children].filter(isLabel).map(toMarkup).join(''),
    names: { ...paper.id ? { id: paper.id } : {}, ...namesOf(paper) }, removed, fixed: [...fixed].map(([reason, count]) => ({ reason, count })),
  };
}
// Puts raw elements together that follow each other, when there are very many. If shapes stand between them, those go along.
function bunches(items) {
  const nodesOf = ({ node, nodes = [node] }) => nodes, one = ({ node, nodes = [node], ...item }) => ({ ...item, nodes });
  const together = list => ({ nodes: list.flatMap(nodesOf) });
  const raws = items.filter(item => !item.element), blended = raws.filter(({ blend }) => blend && blend !== 'normal').length;
  if (raws.length <= MOST_RAW) return items.map(one);
  if (blended > MOST_RAW) return [together(items)];
  const most = Math.ceil(raws.length / MOST_RAW), list = [];
  for (const item of items) {
    const last = list.at(-1);
    if (!item.element && last && !last.element && !last.blend && !item.blend?.replace('normal', '') && Boolean(last.hidden) === Boolean(item.hidden) && last.nodes.length < most) last.nodes.push(...nodesOf(item));
    else list.push({ ...one(item), blend: item.blend?.replace('normal', '') });
  }
  if (list.filter(item => !item.element).length <= MOST_RAW * 3) return list;
  // Something that blends has to stay with what is below it.
  if (blended) return [together(items)];
  const size = Math.ceil(items.length / MOST_RAW);
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))
    .flatMap(part => part.every(({ hidden }) => hidden) ? [{ ...together(part), hidden: true }] : part.some(item => !item.element) ? [together(part)] : part.map(one));
}

export async function readDrawing(text, write) {
  const { frame, page, close } = await drawingFrame();
  try {
    const file = await openSVG(text, page), { root: paper, removed, fonts, rest, together } = file;
    let root = paper;
    const rules = [fonts, rest].filter(Boolean).join('\n');
    // A style block in the drawing would count for rules that ask for the position of an element.
    if (together.size) {
      const own = new page.defaultView.CSSStyleSheet();
      own.replaceSync(rules);
      page.adoptedStyleSheets = [own];
    } else if (rules) root.prepend(Object.assign(page.createElementNS(SVG, 'style'), { textContent: rules }));
    if (!root.hasAttribute('color')) {
      // Every rule of the file goes before one in a layer. The sheet is not among those of the file.
      const outside = new page.defaultView.CSSStyleSheet();
      outside.replaceSync(`@layer{:root{color:${PAGE_COLOR}}}`);
      page.adoptedStyleSheets = [...page.adoptedStyleSheets, outside];
    }
    joinTransforms(root);
    let size = boardOf(root, removed);
    const { board, board: { px = 1 } } = size, wide = board.w * px, high = board.h * px;
    // Browsers have no larger pages.
    frame.style.width = Math.min(32000, Math.max(1, wide)) + 'px';
    frame.style.height = Math.min(32000, Math.max(1, high)) + 'px';
    const look = page.defaultView.getComputedStyle(root), clip = simpleClip(look, page);
    // A clip path that cuts off nothing of the picture.
    if (clip && contains(clip, { x: 0, y: 0, w: wide, h: high }, 0)) { root.removeAttribute('clip-path'); root.style.setProperty('clip-path', 'none', 'important'); }
    const own = ['transform', 'transition'].map(name => [name, root.style.getPropertyValue(name), root.style.getPropertyPriority(name)]);
    for (const [name] of own) root.style.setProperty(name, 'none', 'important');
    const box = root.getBoundingClientRect(), place = [box.x, box.y];
    for (const [name, value, priority] of own) if (value) root.style.setProperty(name, value, priority); else root.style.removeProperty(name);
    const corners = cornersOf(root, size), from = { size, place, corners, blends: () => blending(root, rest).blendedIn(root).length > 0 }, whole = wholeReason(root, look, from), isFrame = !whole && needsFrame(look, from);
    const sides = name => SIDES.map(side => parseFloat(look[name.replace('*', side)]) / px || 0), border = sides('border*Width'), padding = sides('padding*'), isPadded = !corners && padding.some(Boolean);
    const pictures = whole || isFrame || isPadded ? await drawnPictures(text, board) : null;
    const asPicture = (reason, markup = pictures.all(), shown = board) => {
      const names = { ...paper.id ? { id: paper.id } : {}, ...namesOf(paper) }, about = [...paper.children].filter(isLabel).map(toMarkup).join(''), all = { x: 0, y: 0, w: shown.w, h: shown.h };
      return { elements: [{ type: 'raw', rawTag: 'image', name: 'Drawing', rawInner: toMarkup(pictureNode(page, markup, shown)), needs: [], m: IDENTITY, bbox: all, view: all }], board: shown, defs: {}, sheet: '', about, names, removed, fixed: [{ reason, count: 1 }], hasRoom: false };
    };
    if (whole) return asPicture(whole);
    const edgeReason = !corners || look.clipPath !== 'none' ? 'clipping' : hasMask(root, look) ? 'masks' : 'filters', outside = corners ? takenEdge(root, look) : '';
    if (outside) corners.turn = IDENTITY;
    if (look.outlineStyle !== 'none' && !isFrame) removed.push('the outline of the drawing');
    const turn = turnOf(look, px), isTurned = turn !== IDENTITY;
    const edge = isPadded && { markup: isTurned ? '' : pictures.edge(), box: { x: border[3], y: border[0], w: padding[3] + board.w + padding[1], h: padding[0] + board.h + padding[2] } };
    const moved = framed(size, root, { isCounted: together.size > 0, isRuled: rest, corners, place, frame: isFrame && pictures.frame() });
    if (moved) ({ root, size } = moved);
    else if (isTurned) size = { ...size, m: multiply(turn, size.m) };
    // With the size of its own units the drawing has no scale of its own, and lengths in percent stay the same.
    for (const name of ['viewBox', 'preserveAspectRatio', 'transform', 'x', 'y']) root.removeAttribute(name);
    if (moved) paper.removeAttribute('transform');
    for (const name of ['width', 'height', 'overflow', 'min-width', 'max-width', 'min-height', 'max-height', 'margin', 'padding', 'border', 'transform', ...rest ? [] : ['translate', 'rotate', 'scale']]) paper.style.removeProperty(name);
    // What a rule that stays does to the whole drawing is in the matrix already.
    for (const node of new Set([paper, root])) {
      const look = page.defaultView.getComputedStyle(node);
      if (look.animationName === 'none') for (const name of ['transform', 'translate', 'rotate', 'scale']) if ((look[name] || 'none') !== 'none') node.style.setProperty(name, 'none', 'important');
    }
    if (!paper.getAttribute('style')) paper.removeAttribute('style');
    root.setAttribute('width', size.space.w);
    root.setAttribute('height', size.space.h);
    if (corners?.inner) {
      const id = freeId(page, 'corners'), node = moved?.holder ?? root, m = moved ? IDENTITY : multiply(inverse(size.m), corners.turn), d = pathText(mappedPoints(m, roundedPoints(corners.inner.box, corners.inner.radii)), true, DIGITS);
      // Rules that stay can name every element.
      Object.assign(corners, { node, id, markup: `<clipPath id="${id}"${rest ? ' style="transform:none!important;clip-path:none!important"' : ''}><path d="${d}"${rest ? ' style="display:inline!important;visibility:visible!important;transform:none!important;clip-path:none!important"' : ''}/></clipPath>` });
      if (rest) node.style.setProperty('clip-path', `url("#${id}")`, 'important'); else node.setAttribute('clip-path', `url(#${id})`);
    }
    root.pauseAnimations?.();
    root.setCurrentTime?.(0);
    if (fonts) {
      root.getBBox();
      await Promise.race([page.fonts.ready, new Promise(resolve => setTimeout(resolve, 3000))]);
    }
    const drawing = await inTurns(drawingSteps({ ...file, ...size, root, paper, corners, picture: moved?.picture, edge, outside, length: text.length })), hasRoom = Boolean(moved?.hasRoom);
    if (!drawing) return asPicture('clipping');
    return outside ? { ...asPicture(edgeReason, write(drawing, outside), drawing.board), hasRoom } : { ...drawing, hasRoom };
  } finally { close(); }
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
    } catch (error) { if (loadProblem(error)) throw error; /* These cannot be read. */ }
  }
  return found;
}
