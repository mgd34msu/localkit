// Drawing and saving pictures: canvas creation, export with a checked file format, CSS filters that
// also work in browsers without canvas filters, and helpers for pictures with transparent parts.
// filterPixels(), flattenPixels() and formatOf() work on plain bytes, so Node can test them.
import { clamp } from '../tools/schema.js';
import { cannotLoad } from './loading.js';

export const fitsCanvas = (width, height) => width >= 1 && height >= 1 && width * height <= 64000000 && width <= 16384 && height <= 16384;
export function canvasOf(width, height) {
  if (!fitsCanvas(width, height)) throw new Error('Choose image dimensions between 1 and 16,384 pixels, up to 64 megapixels.');
  return anyCanvas(width, height);
}
function anyCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}
// The context of a canvas with something that the user has drawn, or that is drawn once and then stays on the page. It is
// kept in memory. A canvas on the graphics card is empty when the browser has to start its graphics process again, for
// example after the computer slept. Where that would make drawing slow, the canvas is drawn anew on 'contextrestored'.
export const keptContext = canvas => canvas.getContext('2d', { willReadFrequently: true });
export const isSafari = 'GestureEvent' in globalThis;
// The same for a bitmap, with what is noted on it. Safari has all of them in its graphics process, so there it becomes a canvas.
export function keptPicture(bitmap) {
  if (!isSafari || bitmap instanceof HTMLCanvasElement) return bitmap;
  const canvas = anyCanvas(bitmap.width, bitmap.height), ctx = keptContext(canvas);
  if (!canvasWorks(canvas)) return bitmap;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return Object.assign(canvas, bitmap, { close: () => { canvas.width = canvas.height = 0; } });
}
// Safari sends no 'contextrestored', and iPhones and iPads can end the graphics process while another app is in front. So when the
// page is back, a canvas that is empty only then tells it. It has this size because small ones are not on the graphics card.
if (isSafari && globalThis.document) {
  let sign = null;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { sign ??= anyCanvas(512, 512).getContext('2d', { willReadFrequently: false }); sign.fillRect(0, 0, 512, 512); return; }
    if (!sign || sign.getImageData(0, 0, 1, 1).data[3]) return;
    for (const canvas of document.querySelectorAll('canvas')) canvas.dispatchEvent(new Event('contextrestored'));
  });
}
// A canvas above the browser's limit accepts all drawing calls but stays empty. In Firefox every call on it is an error.
// Call this before drawing.
export function canvasWorks(canvas) {
  try {
    const ctx = canvas.getContext('2d'), corner = [canvas.width - 1, canvas.height - 1, 1, 1];
    ctx.save();
    try {
      ctx.resetTransform();
      ctx.fillRect(...corner);
      const works = ctx.getImageData(...corner).data[3] > 0;
      ctx.clearRect(...corner);
      return works;
    } finally { ctx.restore(); }
  } catch { return false; } // No memory for this size, or no canvas at all
}

// drawImage() that keeps fine detail when a picture is made much smaller. By default browsers skip pixels, and Firefox and
// Safari do so with the setting for high quality too. There the picture is halved until less than a factor of 2 is left,
// because halving uses every pixel. What is left is drawn in twice the size and halved as well, from a factor of 1.3 on:
// below that, the browser alone comes closer. Safari makes all halvings but the last in one step, see averagesAtOnce().
// `area` is the same as for drawImage().
export function drawSmooth(ctx, image, ...area) {
  const before = ctx.imageSmoothingQuality;
  ctx.imageSmoothingQuality = 'high';
  const [wide, high] = sizeOf(image);
  let from = area.length === 8 ? area.slice(0, 4) : [0, 0, wide, high];
  const [x, y, width = wide, height = high] = area.length === 8 ? area.slice(4) : area;
  const matrix = ctx.getTransform(), { a, b, c, d } = matrix, across = Math.abs(width) * Math.hypot(a, b), down = Math.abs(height) * Math.hypot(c, d);
  if (image.large && (across > from[2] || down > from[3])) {
    const { large } = image, more = [large.width / wide, large.height / high];
    from = from.map((side, i) => side * more[i % 2]);
    image = large;
    area = [...from, x, y, width, height];
  }
  // One pixel is the end: a line drawn thinner than half a pixel would be halved for ever.
  const tooLong = (length, drawn, factor = 2) => length > 1 && length >= drawn * factor;
  // How many times smaller the next step makes a side
  const step = (length, drawn) => {
    let factor = 1;
    while (tooLong(Math.ceil(length / factor), drawn)) factor *= 2;
    return averagesAtOnce() ? factor : Math.min(factor, 2);
  };
  let source = image;
  const use = next => { if (source !== image) source.width = source.height = 0; source = next; from = [0, 0, next.width, next.height]; };
  const seen = across && down;
  for (let next; seen && (tooLong(from[2], across) || tooLong(from[3], down)) && !averages() && (next = reduced(source, from, step(from[2], across), step(from[3], down)));) use(next);
  const last = [tooLong(from[2], across, 1.3), tooLong(from[3], down, 1.3)];
  const small = seen && last.includes(true) && !averages() && twiceHalved(source, from, [x, y, width, height], matrix, [across, down], last);
  if (small) {
    use(small.canvas);
    if (small.at) { ctx.resetTransform(); ctx.drawImage(source, ...small.at); ctx.setTransform(matrix); }
    else ctx.drawImage(source, x, y, width, height);
  } else if (source === image) ctx.drawImage(image, ...area);
  else ctx.drawImage(source, ...from, x, y, width, height);
  if (source !== image) source.width = source.height = 0;
  ctx.imageSmoothingQuality = before;
}
// The part `from` of a picture as drawImage() with this matrix would draw it to `area`, reduced as described above on the
// sides that `last` names. `at` is the place of its first pixel on the canvas. Turned pictures have none: theirs is drawn
// to the area. Returns null where the browser has no room for it.
function twiceHalved(image, from, area, { a, b, c, d, e, f }, size, [across, down]) {
  const scale = [across ? 2 : 1, down ? 2 : 1], straight = !b && !c;
  // The pixels of the canvas that the area touches, so that nothing has to be moved by a part of a pixel afterwards
  const ends = straight ? [[a * area[0] + e, a * (area[0] + area[2]) + e], [d * area[1] + f, d * (area[1] + area[3]) + f]].map(pair => pair.sort((one, two) => one - two)) : size.map(length => [0, length]);
  const near = value => Math.abs(value - Math.round(value)) < 1e-3 ? Math.round(value) : value;
  const at = ends.map(([start]) => Math.floor(near(start))), sides = ends.map(([, end], i) => Math.max(1, straight ? Math.ceil(near(end)) - at[i] : Math.round(end)));
  const large = sides.map((side, i) => side * scale[i]);
  if (!fitsCanvas(...large)) return null;
  const canvas = anyCanvas(...large), ctx = canvas.getContext('2d');
  if (!canvasWorks(canvas)) { canvas.width = canvas.height = 0; return null; }
  ctx.imageSmoothingQuality = 'high';
  if (straight) {
    ctx.setTransform(a * scale[0], 0, 0, d * scale[1], (e - at[0]) * scale[0], (f - at[1]) * scale[1]);
    ctx.drawImage(image, ...from, ...area);
  } else ctx.drawImage(image, ...from, 0, 0, ...large);
  const small = reduced(canvas, [0, 0, ...large], ...scale);
  canvas.width = canvas.height = 0;
  return small && { canvas: small, at: straight && at };
}
const sizeOf = image => [image.videoWidth || image.naturalWidth || image.width, image.videoHeight || image.naturalHeight || image.height];
// Whether this browser uses every pixel by itself: a white square of 4 × 4 pixels on 16 × 16 gives 16 in one pixel, or 255
// when only the pixels in the middle count. Safari passes with a factor of 2, 4, 8 or 16 and skips pixels with others, so it is
// not asked.
let averaging = isSafari ? false : undefined;
function averages() {
  if (averaging !== undefined) return averaging;
  const large = anyCanvas(16, 16), small = anyCanvas(1, 1).getContext('2d'), ctx = large.getContext('2d');
  ctx.fillRect(0, 0, 16, 16);
  ctx.fillStyle = '#fff'; ctx.fillRect(6, 6, 4, 4);
  small.imageSmoothingQuality = 'high';
  small.drawImage(large, 0, 0, 1, 1);
  return averaging = small.getImageData(0, 0, 1, 1).data[0] < 128;
}
// Whether this is Safari on one of Apple's systems. With the setting 'medium' it averages whole pictures in memory, by every
// factor and to the nearest number. Halving cuts off fractions there, so white with a little noise would get darker each time.
// WebKit on Linux skips pixels with 'medium' too: stripes of two black and two white pixels, 4.3 times smaller, are no even gray.
let atOnce = isSafari ? undefined : false;
function averagesAtOnce() {
  if (atOnce !== undefined) return atOnce;
  const stripes = keptContext(anyCanvas(64, 2)), small = keptContext(anyCanvas(15, 1));
  stripes.fillRect(0, 0, 64, 2);
  stripes.fillStyle = '#fff';
  for (let x = 2; x < 64; x += 4) stripes.fillRect(x, 0, 2, 2);
  small.imageSmoothingQuality = 'medium';
  small.drawImage(stripes.canvas, 0, 0, 15, 1);
  return atOnce = small.getImageData(0, 0, 15, 1).data.every((value, i) => i % 4 === 3 || value > 100 && value < 155);
}
// A part of a picture made smaller by these factors, which are powers of 2. Returns null where Safari has no room for it.
function reduced(image, [x, y, width, height], across, down) {
  const [wide, high] = sizeOf(image);
  if (across * down > 1 && averagesAtOnce() && (x || y || width !== wide || height !== high)) { // It skips pixels in parts of pictures.
    const part = reduced(image, [x, y, width, height], 1, 1), small = part && reduced(part, [0, 0, part.width, part.height], across, down);
    if (part) part.width = part.height = 0;
    return small;
  }
  const canvas = anyCanvas(across > 1 ? Math.ceil(width / across) : width, down > 1 ? Math.ceil(height / down) : height), ctx = canvas.getContext('2d', isSafari ? { willReadFrequently: true } : undefined);
  if (isSafari && !canvasWorks(canvas)) { canvas.width = canvas.height = 0; return null; }
  if (Math.max(across, down) > 2) ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(image, x, y, width, height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// The picture over a plain background, for file formats without transparency.
export function flattened(canvas, background = '#ffffff') {
  const flat = anyCanvas(canvas.width, canvas.height);
  const ctx = flat.getContext('2d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, flat.width, flat.height);
  ctx.drawImage(canvas, 0, 0);
  return flat;
}

// Names the format of image file data from its first bytes, or returns ''.
export function formatOf(bytes) {
  const text = (from, to) => String.fromCharCode(...bytes.subarray(from, to));
  if (text(1, 4) === 'PNG' && bytes[0] === 137) return 'PNG';
  if (bytes[0] === 255 && bytes[1] === 216) return 'JPEG';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'WebP';
  if (text(4, 8) === 'ftyp' && /avi[fs]/.test(text(8, 32))) return 'AVIF';
  return '';
}
// The size a picture has in a file of this format. WebP allows one pixel per side less than canvasOf().
export function sizeInFile(width, height, format) {
  const scale = format === 'WebP' ? Math.min(1, 16383 / width, 16383 / height) : 1;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
// The bundled encoders. Each keeps a failed start for good, so it is started here, and once more after a failure.
const encoders = { AVIF: () => import('@jsquash/avif/encode.js'), WebP: () => import('@jsquash/webp/encode.js') }, started = {};
async function encoderFor(format) {
  const { default: encode, init } = await encoders[format]();
  try { await (started[format] ||= init()); } catch (error) {
    delete started[format];
    throw new Error(cannotLoad(`The encoder for ${format} pictures`), { cause: error });
  }
  return encode;
}
// Saves a canvas as 'PNG', 'JPEG', 'WebP' or 'AVIF'. JPEG gets the background color behind transparent parts.
// The file has the size that sizeInFile() gives.
// Browsers answer with a PNG when they cannot write a format; the bundled encoders take over for WebP and AVIF.
export async function imageBlob(canvas, format = 'PNG', quality = 90, background = '#ffffff') {
  const mime = 'image/' + format.toLowerCase();
  const { width, height } = sizeInFile(canvas.width, canvas.height, format);
  let source = format === 'JPEG' ? flattened(canvas, background) : canvas;
  if (width !== canvas.width || height !== canvas.height) {
    source = anyCanvas(width, height);
    drawSmooth(source.getContext('2d'), canvas, 0, 0, width, height);
  }
  let output = await new Promise(resolve => source.toBlob(resolve, mime, quality / 100));
  if (!output) throw new Error(`The browser could not save a ${format} picture of ${canvas.width} × ${canvas.height} pixels. Choose a smaller size.`);
  if (formatOf(new Uint8Array(await output.slice(0, 32).arrayBuffer())) !== format) {
    if (!['AVIF', 'WebP'].includes(format)) throw new Error('This browser does not support ' + format + ' export.');
    const encode = await encoderFor(format);
    const pixels = source.getContext('2d').getImageData(0, 0, source.width, source.height);
    output = new Blob([await encode(pixels, { quality })], { type: mime });
  }
  return output;
}

export const hasCanvasFilter = () => 'filter' in CanvasRenderingContext2D.prototype;

// drawImage() with a CSS filter such as 'brightness(120%) blur(3px)'. `area` is what follows the image in
// drawImage(): x, y, or x, y, width, height, or the source rectangle and then these four.
// With `repeatEdges` a blur treats the picture as if its border pixels went on forever, so the border
// neither fades nor becomes transparent, and nothing is drawn outside the area.
export function drawFiltered(ctx, image, filter, area = [0, 0], { repeatEdges = false } = {}) {
  const steps = parseFilter(filter);
  const radius = Math.max(0, ...steps.filter(step => step.name === 'blur').map(step => step.value));
  // Firefox cuts the result of each step at the edges of the canvas, so a blur behind another step would mix in nothing from
  // outside. There the steps in front of it are drawn on a canvas of their own.
  const blurAt = steps.findIndex(step => step.name === 'blur'), split = blurAt > 0 && hasCanvasFilter() && cutsFilters();
  const css = list => list.map(({ name, value }) => `${name}(${value}${{ blur: 'px', 'hue-rotate': 'deg' }[name] || ''})`).join(' ');
  if (hasCanvasFilter() && !(repeatEdges && radius)) {
    const ready = split && partInReach(ctx, image, css(steps.slice(0, blurAt)), area, Math.ceil(radius * 3) + 1);
    ctx.save();
    ctx.filter = ready ? css(steps.slice(blurAt)) : steps.length ? filter : 'none';
    ctx.drawImage(...ready || [image, ...area]);
    ctx.restore();
    if (ready) ready[0].width = ready[0].height = 0;
    return;
  }
  if (!steps.length) { ctx.drawImage(image, ...area); return; }
  const [imageWidth, imageHeight] = sizeOf(image);
  const from = area.length === 8 ? area.slice(0, 4) : [0, 0, imageWidth, imageHeight];
  let [x, y, width = imageWidth, height = imageHeight] = area.length === 8 ? area.slice(4) : area;
  if (width < 0) { x += width; width = -width; }
  if (height < 0) { y += height; height = -height; }
  if (!width || !height) return;
  const margin = Math.ceil(radius * 3);
  const left = Math.floor(x) - margin, top = Math.floor(y) - margin;
  const wide = Math.ceil(x + width) - Math.floor(x), high = Math.ceil(y + height) - Math.floor(y);
  const work = anyCanvas(wide + margin * 2, high + margin * 2);
  const wctx = work.getContext('2d', { willReadFrequently: !hasCanvasFilter() });
  wctx.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
  wctx.imageSmoothingQuality = ctx.imageSmoothingQuality;
  if (split) wctx.filter = css(steps.slice(0, blurAt));
  wctx.drawImage(image, ...from, x - left, y - top, width, height);
  if (split) wctx.filter = 'none';
  if (repeatEdges && margin) extendEdges(wctx, margin, wide, high);
  if (hasCanvasFilter()) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, width, height);
    ctx.clip();
    ctx.filter = split ? css(steps.slice(blurAt)) : filter;
    ctx.drawImage(work, left, top);
    ctx.restore();
    return;
  }
  const pixels = wctx.getImageData(0, 0, work.width, work.height);
  filterPixels(pixels.data, work.width, work.height, filter);
  wctx.putImageData(pixels, 0, 0);
  if (repeatEdges) ctx.drawImage(work, margin, margin, wide, high, left + margin, top + margin, wide, high);
  else ctx.drawImage(work, left, top);
}
// Whether this browser leaves out what lies beyond the canvas when a blur follows another step
let cutting;
function cutsFilters() {
  if (cutting !== undefined) return cutting;
  const black = anyCanvas(48, 48), ctx = anyCanvas(8, 8).getContext('2d');
  black.getContext('2d').fillRect(0, 0, 48, 48);
  ctx.filter = 'contrast(1.5) blur(3px)';
  ctx.drawImage(black, -20, -20);
  return cutting = ctx.getImageData(0, 0, 1, 1).data[3] < 230;
}
// The part of a picture that lies on the canvas or up to `reach` pixels beside it, drawn with a filter, and where it
// belongs: the arguments for drawImage(). Returns null for a picture that does not reach beyond the canvas.
function partInReach(ctx, image, filter, area, reach) {
  const [imageWidth, imageHeight] = sizeOf(image), from = area.length === 8 ? area.slice(0, 4) : [0, 0, imageWidth, imageHeight];
  const [x, y, width = imageWidth, height = imageHeight] = area.length === 8 ? area.slice(4) : area, matrix = ctx.getTransform(), { canvas } = ctx;
  const corners = (transform, [left, top, right, bottom]) => {
    const points = [[left, top], [right, top], [left, bottom], [right, bottom]].map(([px, py]) => transform.transformPoint({ x: px, y: py }));
    return [Math.min, Math.max].flatMap(end => ['x', 'y'].map(side => end(...points.map(point => point[side]))));
  };
  const drawn = corners(matrix, [x, y, x + width, y + height]);
  if (!width || !height || !matrix.inverse().is2D || drawn[0] >= 0 && drawn[1] >= 0 && drawn[2] <= canvas.width && drawn[3] <= canvas.height) return null;
  const seen = corners(matrix.inverse(), [-reach, -reach, canvas.width + reach, canvas.height + reach]);
  // Whole pixels of the picture along each side, and their place in the area
  const cut = [[x, width], [y, height]].map(([start, length], i) => {
    const ends = [seen[i], seen[i + 2]].map(end => from[i] + Math.min(1, Math.max(0, (end - start) / length)) * from[i + 2]).sort((one, two) => one - two);
    const first = Math.max(from[i], Math.floor(ends[0])), size = Math.min(from[i] + from[i + 2], Math.ceil(ends[1])) - first, scale = length / from[i + 2];
    return { first, size, start: start + (first - from[i]) * scale, length: size * scale };
  });
  if (!cut.every(({ size }) => size > 0)) return null;
  // No more pixels than are drawn
  const sides = cut.map(({ size, length }, i) => Math.max(1, Math.min(Math.ceil(size), Math.ceil(Math.abs(length) * (i ? Math.hypot(matrix.c, matrix.d) : Math.hypot(matrix.a, matrix.b))))));
  const work = anyCanvas(...sides), wctx = work.getContext('2d');
  Object.assign(wctx, { imageSmoothingEnabled: ctx.imageSmoothingEnabled, imageSmoothingQuality: ctx.imageSmoothingQuality, filter });
  wctx.drawImage(image, cut[0].first, cut[1].first, cut[0].size, cut[1].size, 0, 0, ...sides);
  return [work, cut[0].start, cut[1].start, cut[0].length, cut[1].length];
}
function extendEdges(ctx, margin, width, height) {
  const { canvas } = ctx;
  ctx.imageSmoothingEnabled = false;
  const right = margin + width, bottom = margin + height;
  ctx.drawImage(canvas, margin, margin, 1, height, 0, margin, margin, height);
  ctx.drawImage(canvas, right - 1, margin, 1, height, right, margin, margin, height);
  ctx.drawImage(canvas, 0, margin, canvas.width, 1, 0, 0, canvas.width, margin);
  ctx.drawImage(canvas, 0, bottom - 1, canvas.width, 1, 0, bottom, canvas.width, margin);
}

// Splits a CSS filter into [{ name, value }] and leaves out steps that change nothing.
export function parseFilter(filter) {
  const idle = { brightness: 1, contrast: 1, saturate: 1, 'hue-rotate': 0, blur: 0, grayscale: 0, sepia: 0, invert: 0 };
  const steps = [...String(filter || '').matchAll(/(?<![a-z-])([a-z-]+)\(\s*(?!\s)([-+.\de]*)\s*(?!\s)(%|deg|px)?\s*\)/gi)].map(([, name, number, unit]) => {
    const known = name.toLowerCase();
    if (!(known in idle)) throw new Error('Unknown filter: ' + name);
    const value = number === '' ? (['hue-rotate', 'blur'].includes(known) ? 0 : 1) : Number(number) / (unit === '%' ? 100 : 1);
    return { name: known, value: ['grayscale', 'sepia', 'invert'].includes(known) ? clamp(value, 0, 1) : known === 'hue-rotate' ? value : Math.max(0, value) };
  });
  return steps.filter(step => step.value !== idle[step.name]);
}
// Color matrices from the W3C Filter Effects specification: three rows of red, green, blue and offset.
function colorMatrix(name, amount) {
  const same = 1 - amount;
  switch (name) {
    case 'brightness': return [amount, 0, 0, 0, 0, amount, 0, 0, 0, 0, amount, 0];
    case 'contrast': return [amount, 0, 0, 127.5 * same, 0, amount, 0, 127.5 * same, 0, 0, amount, 127.5 * same];
    case 'invert': return [1 - 2 * amount, 0, 0, 255 * amount, 0, 1 - 2 * amount, 0, 255 * amount, 0, 0, 1 - 2 * amount, 255 * amount];
    case 'saturate': case 'grayscale': {
      const s = name === 'saturate' ? amount : same;
      const [r, g, b] = name === 'saturate' ? [.213, .715, .072] : [.2126, .7152, .0722];
      return [r + (1 - r) * s, g - g * s, b - b * s, 0, r - r * s, g + (1 - g) * s, b - b * s, 0, r - r * s, g - g * s, b + (1 - b) * s, 0];
    }
    case 'sepia': return [
      .393 + .607 * same, .769 - .769 * same, .189 - .189 * same, 0,
      .349 - .349 * same, .686 + .314 * same, .168 - .168 * same, 0,
      .272 - .272 * same, .534 - .534 * same, .131 + .869 * same, 0,
    ];
    default: {
      const cos = Math.cos(amount * Math.PI / 180), sin = Math.sin(amount * Math.PI / 180);
      return [
        .213 + cos * .787 - sin * .213, .715 - cos * .715 - sin * .715, .072 - cos * .072 + sin * .928, 0,
        .213 - cos * .213 + sin * .143, .715 + cos * .285 + sin * .14, .072 - cos * .072 - sin * .283, 0,
        .213 - cos * .213 - sin * .787, .715 - cos * .715 + sin * .715, .072 + cos * .928 + sin * .072, 0,
      ];
    }
  }
}
// Applies a CSS filter to RGBA bytes in place. Supports brightness, contrast, saturate, hue-rotate, blur, grayscale, sepia and invert.
export function filterPixels(data, width, height, filter) {
  for (const { name, value } of parseFilter(filter)) {
    if (name === 'blur') { blurPixels(data, width, height, value); continue; }
    const m = colorMatrix(name, value);
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      data[i] = m[0] * r + m[1] * g + m[2] * b + m[3];
      data[i + 1] = m[4] * r + m[5] * g + m[6] * b + m[7];
      data[i + 2] = m[8] * r + m[9] * g + m[10] * b + m[11];
    }
  }
  return data;
}
// Gaussian blur. Colors are weighted by their opacity. Large radii use three box blurs, as browsers do.
function blurPixels(data, width, height, sigma) {
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] / 255;
    if (alpha < 1) { data[i] *= alpha; data[i + 1] *= alpha; data[i + 2] *= alpha; }
  }
  const pass = sigma < 2 ? kernelPass(sigma) : boxPass(sigma);
  const line = new Float64Array(Math.max(width, height)), spare = new Float64Array(line.length);
  for (let c = 0; c < 4; c++) {
    for (let y = 0; y < height; y++) pass(data, (y * width) * 4 + c, 4, width, line, spare);
    for (let x = 0; x < width; x++) pass(data, x * 4 + c, width * 4, height, line, spare);
  }
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] / 255;
    if (alpha > 0 && alpha < 1) { data[i] /= alpha; data[i + 1] /= alpha; data[i + 2] /= alpha; }
  }
}
function kernelPass(sigma) {
  const reach = Math.ceil(sigma * 3);
  const weights = Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma)));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return (data, start, step, count, line) => {
    for (let i = 0; i < count; i++) line[i] = data[start + i * step];
    for (let i = 0; i < count; i++) {
      let sum = 0;
      for (let k = Math.max(0, reach - i), last = Math.min(weights.length, count + reach - i); k < last; k++) sum += weights[k] * line[i + k - reach];
      data[start + i * step] = sum / total;
    }
  };
}
function boxPass(sigma) {
  // Three odd box widths whose combined variance matches the wanted radius.
  const ideal = Math.sqrt(4 * sigma * sigma + 1);
  const small = Math.floor(ideal) % 2 ? Math.floor(ideal) : Math.floor(ideal) - 1;
  const smallCount = Math.round((12 * sigma * sigma - 3 * small * small - 12 * small - 9) / (-4 * small - 4));
  const reaches = [0, 1, 2].map(i => ((i < smallCount ? small : small + 2) - 1) / 2);
  return (data, start, step, count, line, spare) => {
    for (let i = 0; i < count; i++) line[i] = data[start + i * step];
    let from = line, to = spare;
    for (const reach of reaches) {
      let sum = 0;
      for (let i = 0; i < Math.min(reach, count); i++) sum += from[i];
      for (let i = 0; i < count; i++) {
        if (i + reach < count) sum += from[i + reach];
        if (i - reach - 1 >= 0) sum -= from[i - reach - 1];
        to[i] = sum / (reach * 2 + 1);
      }
      [from, to] = [to, from];
    }
    for (let i = 0; i < count; i++) data[start + i * step] = from[i];
  };
}

export function isOpaque(data) {
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return false;
  return true;
}
// Lays RGBA bytes over a plain grey level in place. Without a level, it takes white for mostly dark pictures and
// black for mostly light ones, so that the picture stays visible. Opaque pictures are left as they are.
export function flattenPixels(data, level) {
  let weight = 0, light = 0;
  for (let i = 0; i < data.length; i += 4) {
    weight += data[i + 3];
    light += data[i + 3] * (data[i] * .299 + data[i + 1] * .587 + data[i + 2] * .114);
  }
  if (weight === data.length / 4 * 255) return data;
  const back = level ?? (light < weight * 128 || !weight ? 255 : 0);
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] / 255;
    if (alpha === 1) continue;
    for (let c = 0; c < 3; c++) data[i + c] = data[i + c] * alpha + back * (1 - alpha);
    data[i + 3] = 255;
  }
  return data;
}
// The same for a whole canvas. For tools that look at brightness, such as code scanners and text recognition.
export function flattenCanvas(canvas, level) {
  const ctx = canvas.getContext('2d');
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  flattenPixels(pixels.data, level);
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}
