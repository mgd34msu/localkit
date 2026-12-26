// Asks the browser how it lays out the svg element of a file.
import { pieceReader } from './pieces.js';
import { steadyLinks } from './picture-colors.js';
import { readyImage } from './ready-image.js';

const SVG = 'http://www.w3.org/2000/svg';

// An empty drawing in a page of its own, where its styles meet no others and no script can run. Returns { frame, page, close }.
export async function drawingFrame(width = 800, height = 600) {
  const frame = document.createElement('iframe'), link = URL.createObjectURL(new Blob([`<svg xmlns="${SVG}"/>`], { type: 'image/svg+xml' }));
  const close = () => { frame.remove(); URL.revokeObjectURL(link); };
  frame.sandbox = 'allow-same-origin';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;border:0;visibility:hidden;pointer-events:none`;
  try { await new Promise((resolve, reject) => { frame.onload = resolve; frame.onerror = reject; frame.src = link; document.body.append(frame); }); }
  catch (error) { close(); throw error; }
  return { frame, page: frame.contentDocument, close };
}

// The properties of the svg element that count in pixels of the page and not in units of the drawing: those along its width,
// those along its height, those with one value for each, and those that can go in any direction.
const listed = text => text.trim().split(/\s+/);
const ACROSS = listed('left right padding-left padding-right margin-left margin-right border-left-width border-right-width');
const DOWN = listed('top bottom padding-top padding-bottom margin-top margin-bottom border-top-width border-bottom-width');
const BOTH = listed(`border-top-left-radius border-top-right-radius border-bottom-right-radius border-bottom-left-radius transform-origin translate
  background-position background-size mask-position mask-size -webkit-mask-position -webkit-mask-size`);
const ANY = listed('outline-width outline-offset box-shadow filter clip-path background-image mask-image -webkit-mask-image');
const isStyled = /\b(?:padding|margin|border|outline|box-shadow|filter|clip-path|inset|left|top|right|bottom|transform|translate|scale|rotate|offset|background|mask)/, OWN = ['transform', 'clip-path', 'mask'];
const isRadius = name => name.endsWith('radius');
// Changes every length in a value of CSS. What is in quotes or in url() is none.
const quotedOrLength = pieceReader(closed => String.raw`url\((?:"[^"]*"\)|${closed('[^)]*', '\\)')})|"[^"]*"|(-?(?:(?<!\d)\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)px`);
const lengths = (text, write) => quotedOrLength.replace(text, (all, value) => value === undefined ? all : Number(value) ? write(Number(value)) : '0px');
const share = (value, whole) => String(Number((value / whole * 100).toPrecision(9)));
async function sizeOf(markup) {
  const link = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
  try { const image = await readyImage(link); return { width: image.naturalWidth, height: image.naturalHeight }; }
  catch { return { width: 0, height: 0 }; }
  finally { URL.revokeObjectURL(link); }
}

// The drawing as a picture in another one, where every browser lays it out at its own size, and `by` times as large. With `clip`,
// a value of clip-path, that cuts off what is outside of it.
export const framedPicture = (markup, width, height, { clip, by = 1 } = {}) => `<svg xmlns="${SVG}" viewBox="0 0 ${width} ${height}" width="${width * by}" height="${height * by}"><image width="${width}" height="${height}"${clip ? ` style="clip-path:${clip}"` : ''} href="data:image/svg+xml,${encodeURIComponent(markup)}"/></svg>`;

// Firefox lays the svg element of a picture out at the size at which the picture is drawn, and only what is in it grows and
// shrinks along. A padding of 1000 pixels stays that on a picture of 100, where nothing of the drawing is left. So this writes
// lengths of the svg element as shares of the picture, which are the same everywhere. Chromium and Firefox also paint the
// background of a picture outside of round corners, and no browser does that where the svg element stands in a page.
// What cannot be written as shares, such as a path or the shapes of a clipPath or a mask in the drawing, needs the drawing as a
// picture in a picture, which is longer. So do the shadows of text: no browser lets them grow along.
// Pictures in the drawing that name their colors become plain ones in Firefox on a screen with a profile, see picture-colors.js.
// `size` is what the browser reports for the picture, as { width, height }, when that is known.
export async function steadyDrawing(given, size) {
  const markup = await steadyLinks(given);
  if (!/\b(?:style|transform|clip-path|mask)\b/.test(markup)) return markup;
  const root = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement, styles = [...root.getElementsByTagNameNS(SVG, 'style')], hasShadows = markup.includes('text-shadow');
  // Most files have nothing of this, and asking the browser takes a while.
  if (root.localName !== 'svg' || !hasShadows && !OWN.some(name => root.hasAttribute(name)) && ![root.getAttribute('style') ?? '', ...styles.map(style => style.textContent)].some(text => isStyled.test(text))) return markup;
  const { width, height } = size ?? await sizeOf(markup);
  if (!(width > 0 && height > 0)) return markup;
  const alone = root.cloneNode(false);
  for (const { name } of [...alone.attributes]) if (/^on/i.test(name)) alone.removeAttribute(name);
  for (const style of styles) alone.append(style.cloneNode(true));
  const { page, close } = await drawingFrame(Math.min(32000, width), Math.min(32000, height)); // Browsers have no larger pages.
  try {
    page.replaceChild(page.importNode(alone, true), page.documentElement);
    const look = page.defaultView.getComputedStyle(page.documentElement), changed = new Map(), isMoved = ['transform', 'rotate', 'scale'].some(name => !/^(?:none)?$/.test(look[name]));
    const wide = value => share(value, width) + 'vw', high = value => share(value, height) + 'vh';
    const put = (name, next) => { if (/\dv[wh]\b/.test(next)) changed.set(name, next); };
    for (const name of ACROSS) put(name, lengths(look.getPropertyValue(name), wide));
    for (const name of DOWN) put(name, lengths(look.getPropertyValue(name), high));
    for (const name of ANY) if (look.outlineStyle !== 'none' || !name.startsWith('outline')) put(name, lengths(look.getPropertyValue(name), wide));
    // One radius stands for both directions, and lists have pairs.
    for (const name of BOTH) if (isMoved || name !== 'transform-origin') put(name, look.getPropertyValue(name).split(',').map(pair => {
      const [x, y = isRadius(name) ? x : ''] = pair.trim().split(/\s+/);
      return `${lengths(x, wide)} ${lengths(y, high)}`.trim();
    }).join(', '));
    const matrix = look.transform.match(/^matrix\((.+)\)$/)?.[1].split(',').map(Number);
    if (matrix && (matrix[4] || matrix[5])) changed.set('transform', `translate(${wide(matrix[4])}, ${high(matrix[5])}) matrix(${[...matrix.slice(0, 4), 0, 0].join(', ')})`);
    const isRound = BOTH.some(name => isRadius(name) && /[1-9]/.test(look.getPropertyValue(name))), isMixed = look.backgroundImage !== 'none' || look.boxShadow !== 'none';
    // Cut off by something else as well, it stays what the browser makes of it.
    const ownMask = look.mask || root.getAttribute('mask') || 'none', isWhole = look.clipPath === 'none' && look.filter === 'none' && ownMask.startsWith('none');
    if (isRound && isMixed && !isMoved && isWhole) {
      const box = page.documentElement.getBoundingClientRect(), radii = BOTH.filter(isRadius).map(name => look.getPropertyValue(name).split(' ')).map(([x, y = x]) => [[x, box.width], [y, box.height]].map(([value, side]) => value.endsWith('%') ? `${parseFloat(value) / 100 * side}px` : value));
      return framedPicture(markup, width, height, { clip: `inset(${box.y}px ${width - box.right}px ${height - box.bottom}px ${box.x}px round ${[0, 1].map(axis => radii.map(both => both[axis]).join(' ')).join(' / ')})` });
    }
    const isUnit = /\bpath\(|url\("?#/.test(`${look.clipPath} ${ownMask}`) || (look.offsetPath ?? 'none') !== 'none';
    if (isUnit || hasShadows || /^matrix3d/.test(look.transform) || Math.max(width, height) > 32000) return framedPicture(markup, width, height);
    if (isRound && !isMixed && !/^(?:transparent|rgba\(.*, 0\))$/.test(look.backgroundColor)) {
      changed.set('background-color', 'transparent');
      changed.set('box-shadow', `inset 0 0 0 100vmax ${look.backgroundColor}`);
    }
    if (!changed.size) return markup;
    for (const [name, value] of changed) root.style.setProperty(name, value, 'important');
    return new XMLSerializer().serializeToString(root);
  } finally { close(); }
}
// The same for a file, which the page shows larger or smaller than it is. Returns the file itself when it needs no change.
export async function steadyFile(file) {
  const { svgText } = await import('./pictures.js'), markup = await svgText(file), steady = await steadyDrawing(markup);
  return steady === markup ? file : new Blob([steady], { type: 'image/svg+xml' });
}
