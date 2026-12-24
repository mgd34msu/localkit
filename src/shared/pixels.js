// Pixels behind undo steps and selections, and rectangles { x, y, w, h } in whole pixels.
//
// cutPixels() stores a picture as squares. Each undo step shares the squares that did not change with the step before,
// and a square with a single colour is one number. So a brush stroke on a large photo costs little memory.
// `ctx` is the 2D context of a canvas. Nothing else touches the page, so Node can test this file.

export const PIXEL_SQUARE = 256;

// The part that two rectangles have in common, or null.
export function overlap(a, b) {
  if (!a || !b) return null;
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}
// The smallest rectangle around two others. Either may be null.
export function around(a, b) {
  if (!a || !b) return a || b;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
// The whole pixels around points, with a margin.
export function aroundPoints(points, margin = 0) {
  const xs = points.map(point => point.x), ys = points.map(point => point.y);
  const x = Math.floor(Math.min(...xs) - margin), y = Math.floor(Math.min(...ys) - margin);
  return { x, y, w: Math.ceil(Math.max(...xs) + margin) - x, h: Math.ceil(Math.max(...ys) + margin) - y };
}

const wordsOf = data => new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
const samePart = (a, b) => {
  if (typeof a === 'number' || typeof b === 'number') return a === b;
  const left = wordsOf(a.data), right = wordsOf(b.data);
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
  return true;
};
function eachSquare(width, height, use) {
  let i = 0;
  for (let y = 0; y < height; y += PIXEL_SQUARE) {
    for (let x = 0; x < width; x += PIXEL_SQUARE) use(i++, { x, y, w: Math.min(PIXEL_SQUARE, width - x), h: Math.min(PIXEL_SQUARE, height - y) });
  }
}

// The picture on a canvas as { width, height, parts }. `before` is what an earlier call returned for it, and `area` the
// only part that can have changed since. When nothing has changed, the result is `before` itself. Do not change a result.
export function cutPixels(ctx, before = null, area = null) {
  const { width, height } = ctx.canvas;
  if (before?.width !== width || before.height !== height) before = null;
  let changed = !before;
  const parts = [];
  eachSquare(width, height, (i, { x, y, w, h }) => {
    const old = before?.parts[i];
    if (before && area && !overlap({ x, y, w, h }, area)) { parts.push(old); return; }
    const image = ctx.getImageData(x, y, w, h), words = wordsOf(image.data);
    const part = words.every(word => word === words[0]) ? words[0] : image;
    const same = Boolean(before) && samePart(part, old);
    parts.push(same ? old : part);
    changed ||= !same;
  });
  return changed ? { width, height, parts } : before;
}
// Puts a result of cutPixels() on a canvas of the same size. `shown` is the result that the canvas shows now; without
// it the canvas must be empty.
export function pastePixels(ctx, pixels, shown = null) {
  eachSquare(pixels.width, pixels.height, (i, { x, y, w, h }) => {
    let part = pixels.parts[i];
    if (part === (shown ? shown.parts[i] : 0)) return;
    if (typeof part === 'number') {
      const image = ctx.createImageData(w, h);
      wordsOf(image.data).fill(part);
      part = image;
    }
    ctx.putImageData(part, x, y);
  });
}

// Limits a change to a selection: puts the RGBA bytes of `before` back into `after` where the mask is transparent, and
// mixes both where it is half transparent. Only the opacity of the mask counts.
export function mixPixels(before, after, mask) {
  const old = wordsOf(before), now = wordsOf(after);
  for (let i = 0, a = 3; i < old.length; i++, a += 4) {
    const share = mask[a];
    if (share === 255 || old[i] === now[i]) continue;
    if (!share) { now[i] = old[i]; continue; }
    const kept = before[a] * (255 - share), added = after[a] * share, sum = kept + added;
    for (let c = a - 3; c < a; c++) after[c] = sum ? (before[c] * kept + after[c] * added) / sum : 0;
    after[a] = sum / 255;
  }
  return after;
}
