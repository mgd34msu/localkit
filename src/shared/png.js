// PNG files: pictures with a palette, and storing a large canvas.

// Stores a large canvas as a PNG file without holding up the page. canvas.toBlob() does the work on the page's own
// thread when the user keeps it busy, which takes seconds for a photo.

// Firefox ends a worker that nothing on the page refers to, also while it makes a file, and then no answer ever comes.
const working = new Set();
const inWorker = bitmap => new Promise((resolve, reject) => {
  const worker = new Worker(new URL('./png-worker.js', import.meta.url), { type: 'module' });
  working.add(worker);
  const done = act => value => { working.delete(worker); worker.terminate(); act(value); };
  worker.onmessage = done(({ data }) => resolve(data));
  worker.onerror = done(event => { event.preventDefault(); reject(new Error(event.message)); });
  worker.postMessage(bitmap, [bitmap]);
});
// The canvas as it is at the moment of the call. Later changes of the canvas do not matter, except in older browsers that
// need a second attempt: `isSame` tells whether the canvas still shows the same. The result is null without a file.
export async function pngOf(canvas, isSame = () => true) {
  if (typeof OffscreenCanvas === 'function') {
    try { return await inWorker(await createImageBitmap(canvas)); } catch { /* This browser cannot do it in a worker. */ }
  }
  return isSame() ? new Promise(resolve => canvas.toBlob(resolve, 'image/png')) : null;
}

// Counts colors. Each stands for itself until there are 32,768 of them. Then those that are nearly the same are put together,
// in steps twice as wide each time. That leaves at least 2,048 groups, so a palette can always be filled.
function colorGroups() {
  const slots = 2 ** 16, keys = new Uint32Array(slots);
  let sums = new Float64Array(slots * 5), filled = 0, shift = 0, last = -1, place = 0;
  const put = (r, g, b, a, count, key) => {
    if (key !== last) {
      last = key;
      for (place = Math.imul(key, 0x9e3779b1) >>> 16; sums[place * 5 + 4] && keys[place] !== key;) place = (place + 1) % slots;
      if (!sums[place * 5 + 4]) { keys[place] = key; filled++; }
    }
    const at = place * 5;
    sums[at] += r; sums[at + 1] += g; sums[at + 2] += b; sums[at + 3] += a; sums[at + 4] += count;
  };
  const keyOf = (r, g, b, a) => (a >> shift << 24 | r >> shift << 16 | g >> shift << 8 | b >> shift) >>> 0;
  const widen = () => {
    const before = sums;
    sums = new Float64Array(slots * 5); filled = 0; last = -1; shift++;
    for (let at = 0; at < before.length; at += 5) {
      const [r, g, b, a, count] = before.subarray(at, at + 5);
      if (count) put(r, g, b, a, count, keyOf(r / count, g / count, b / count, a / count));
    }
  };
  return {
    add(r, g, b, a) {
      put(r, g, b, a, 1, keyOf(r, g, b, a));
      if (filled > slots / 2) widen();
    },
    // One [red, green, blue, opacity, number of pixels] for each group
    points() {
      const points = [];
      for (let at = 0; at < sums.length; at += 5) if (sums[at + 4]) points.push([0, 1, 2, 3, 4].map(i => i < 4 ? sums[at + i] / sums[at + 4] : sums[at + 4]));
      return points;
    },
  };
}

// Turns RGBA pixels into numbers of a palette with at most `limit` colors: { palette: [[r, g, b, a], …], indexes }. A picture
// that has no more colors than that keeps every pixel as it is. The palette holds only colors that are used, each once.
export function indexedPicture(pixels, width, limit, dither) {
  const total = pixels.length / 4, indexes = new Uint8Array(total), keyAt = at => pixels[at + 3] ? pixels[at + 3] * 0x1000000 + (pixels[at] << 16 | pixels[at + 1] << 8 | pixels[at + 2]) : 0;
  const known = new Map(), own = [];
  let i = 0;
  for (let last, index; i < total; i++) {
    const key = keyAt(i * 4);
    if (key !== last) {
      index = known.get(last = key);
      if (index === undefined) {
        if (own.length === limit) break;
        known.set(key, index = own.length);
        own.push(key ? [...pixels.subarray(i * 4, i * 4 + 4)] : [0, 0, 0, 0]);
      }
    }
    indexes[i] = index;
  }
  if (i === total) return { palette: own, indexes };

  // Every pixel counts for the palette. Opaque and half-transparent pixels get entries of their own, so that opaque ones
  // stay opaque.
  let clear = false;
  const solid = colorGroups(), sheer = colorGroups();
  for (let at = 0; at < pixels.length; at += 4) {
    const a = pixels[at + 3];
    if (!a) clear = true;
    else (a === 255 ? solid : sheer).add(pixels[at], pixels[at + 1], pixels[at + 2], a);
  }
  // A box of colors, with the channel in which they differ most.
  const boxOf = points => {
    let range = 0, channel = 0;
    for (let c = 0; c < 4; c++) {
      let min = 255, max = 0;
      for (const point of points) { if (point[c] < min) min = point[c]; if (point[c] > max) max = point[c]; }
      if (max - min > range) { range = max - min; channel = c; }
    }
    return { points, range, channel };
  };
  const boxes = [solid, sheer].map(groups => groups.points()).filter(points => points.length).map(boxOf);
  while (boxes.length < limit - Number(clear)) {
    const box = boxes.reduce((best, next) => next.range > best.range ? next : best);
    if (!box.range) break;
    const { points, channel } = box;
    points.sort((a, b) => a[channel] - b[channel]);
    // The place between two different values that is nearest to the middle of all pixels
    const half = points.reduce((sum, point) => sum + point[4], 0) / 2;
    let before = 0, cut = 0, best = Infinity;
    for (let at = 1; at < points.length; at++) {
      before += points[at - 1][4];
      if (points[at][channel] === points[at - 1][channel]) continue;
      if (Math.abs(before - half) < best) { best = Math.abs(before - half); cut = at; }
    }
    boxes.splice(boxes.indexOf(box), 1, boxOf(points.slice(0, cut)), boxOf(points.slice(cut)));
  }
  const averages = boxes.map(({ points }) => {
    const count = points.reduce((sum, point) => sum + point[4], 0);
    return [0, 1, 2, 3].map(c => Math.round(points.reduce((sum, point) => sum + point[c] * point[4], 0) / count));
  });
  const colors = [...new Map(averages.map(color => [color.join(), color])).values()];
  // The nearest color of a list. The search starts at the same green and ends where green alone is further away than the best
  // color so far, so it looks at a few colors of 256 only.
  const finder = list => {
    list.sort((one, other) => one[1] - other[1]);
    const starts = Uint16Array.from({ length: 256 }, (_, green) => (index => index < 0 ? list.length : index)(list.findIndex(color => color[1] >= green)));
    return (r, g, b, a) => {
      let best, distance = Infinity;
      for (const step of [1, -1]) for (let at = starts[g] - (step < 0); at >= 0 && at < list.length; at += step) {
        const color = list[at], green = g - color[1];
        if (green * green >= distance) break;
        const red = r - color[0], blue = b - color[2], alpha = a - color[3], next = red * red + green * green + blue * blue + alpha * alpha;
        if (next < distance) { distance = next; best = color; }
      }
      return best;
    };
  };
  const nearestSolid = finder(colors.filter(color => color[3] === 255)), nearestSheer = finder(colors.filter(color => color[3] < 255));
  const bayer = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
  const palette = [], places = new Map(), empty = [0, 0, 0, 0], nearest = new Map(), nearestOpaque = new Int16Array(2 ** 24).fill(-1); // by color; a Map with millions of them is slow
  const moved = (value, shift) => Math.min(255, Math.max(0, Math.round(value + shift)));
  const placeOf = color => {
    if (!places.has(color)) { places.set(color, palette.length); palette.push(color); }
    return places.get(color);
  };
  for (let i = 0; i < total; i++) {
    const at = i * 4, a = pixels[at + 3], shift = dither && a ? (bayer[Math.floor(i / width) % 4][i % width % 4] - 7.5) * 3 : 0;
    const [r, g, b] = [moved(pixels[at], shift), moved(pixels[at + 1], shift), moved(pixels[at + 2], shift)];
    const color = r << 16 | g << 8 | b;
    if (a === 255) {
      if (nearestOpaque[color] < 0) nearestOpaque[color] = placeOf(nearestSolid(r, g, b, a));
      indexes[i] = nearestOpaque[color];
      continue;
    }
    const key = a && a * 0x1000000 + color;
    if (!nearest.has(key)) nearest.set(key, placeOf(a ? nearestSheer(r, g, b, a) : empty));
    indexes[i] = nearest.get(key);
  }
  return { palette, indexes };
}
