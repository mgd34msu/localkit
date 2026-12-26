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
const isDrawing = link => /^data:image\/svg\+xml/i.test(link);
const loaded = address => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = address; });
// Firefox says that a drawing is loaded before it has what is in the drawings in it, such as a photo in a drawing in this one,
// and leaves that out where the drawing is painted at once. What it has loaded before is there. Returns the pictures, which
// have to be kept until then, or null when there is nothing to wait for.
export function innerPictures(markup) {
  if (!CSS.supports('-moz-appearance', 'none')) return null;
  const drawings = linksIn(markup).filter(isDrawing);
  if (!drawings.length) return null;
  const load = async (link, isInside) => {
    const inner = isDrawing(link) ? linksIn(await (await fetch(link)).text()) : [], held = [];
    for (const one of inner) held.push(...await load(one, true));
    if (isInside || inner.length) held.push(await loaded(link));
    return held;
  };
  return Promise.all(drawings.map(link => load(link, false).catch(() => []))).then(all => all.flat());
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
