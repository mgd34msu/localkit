// The addresses of the pictures in a drawing that are in the file itself.
const CLOSED = { '"': '"', "'": "'", '(': ')', ';': '&quot;' };
export function linksIn(markup) {
  const found = new Set();
  for (let at = markup.indexOf('data:image/'), end; at > 0; at = markup.indexOf('data:image/', end)) {
    const close = CLOSED[markup[at - 1]];
    end = close ? markup.indexOf(close, at) : at + 1;
    if (end < 0) break;
    if (close) found.add(markup.slice(at, end).replaceAll('&amp;', '&'));
  }
  return [...found];
}
// Inkscape writes the ends of the lines in a picture as &#10;, and no address has them.
export const withoutLineEnds = link => link.replace(/&#\w+;/g, '');
const isDrawing = link => /^data:image\/svg\+xml/i.test(link);
const loaded = address => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = address; });
// Firefox says that a drawing is loaded before it has what is in the drawings in it, such as a photo in a drawing in this one,
// and leaves that out where the drawing is painted at once. What it has loaded before is there. Returns the pictures, which
// have to be kept until then, or null when there is nothing to wait for.
export function innerPictures(markup) {
  if (!CSS.supports('-moz-appearance', 'none')) return null;
  const drawings = linksIn(markup).filter(isDrawing);
  if (!drawings.length) return null;
  const load = async (given, isInside) => {
    const link = withoutLineEnds(given), inner = isDrawing(link) ? linksIn(await (await fetch(link)).text()) : [], held = [];
    for (const one of inner) held.push(...await load(one, true));
    if (isInside || inner.length) held.push(await loaded(link));
    return held;
  };
  return Promise.all(drawings.map(link => load(link, false).catch(() => []))).then(all => all.flat());
}

// Safari takes the shadows that CSS gives a drawing for shadows of the canvas that it is drawn on. Those do not grow along with the
// picture, and on a Mac they fall upwards. In an ImageBitmap they are right, so this returns one of `width` by `height` pixels.
const isShadowed = markup => 'GestureEvent' in globalThis && /(?:box|text)-shadow/.test(markup);
export async function withShadows(image, markup, width = image.naturalWidth, height = image.naturalHeight) {
  if (!isShadowed(markup)) return image;
  const [resizeWidth, resizeHeight] = [width, height].map(side => Math.max(1, Math.round(side)));
  return createImageBitmap(image, { resizeWidth, resizeHeight, resizeQuality: 'high' });
}
// The same for a picture that is going to be drawn at several sizes. drawSmooth() takes `large` where it gets larger.
export async function withAllShadows(image, markup) {
  const drawn = await withShadows(image, markup), { width, height } = drawn, by = 2000 / Math.max(width, height);
  if (drawn !== image && by > 1) drawn.large = await withShadows(image, markup, width * by, height * by);
  return drawn;
}

// An <img> with this address, ready to be drawn. In Firefox decode() does not wait for drawings that are in a drawing, but the
// load event does. With `isPart` the file is cut off, and Safari shows what is there of it only without decode().
export async function readyImage(address, isPart = false) {
  const image = new Image(), file = CSS.supports('-moz-appearance', 'none') ? await fetch(address).then(found => found.blob()).catch(() => null) : null;
  const held = file?.type.startsWith('image/svg') ? await innerPictures(await file.text()) : null;
  await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('The browser cannot draw this picture.')); image.src = address; });
  if (!isPart) await image.decode();
  if (held) held.length = 0;
  return image;
}
