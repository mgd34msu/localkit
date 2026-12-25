// Changes to RGBA bytes for photo editing: filters with a kernel, levels per color, areas of a similar color, healing.
// Nothing here touches the page, so Node can test this file.

// Each new pixel is the sum of its neighbors times the numbers of the kernel, a square with an odd side. At the border
// the last pixel repeats. As far as a neighbor is transparent, the pixel itself counts instead, so that the edge of a
// cut-out picture gets no dark or light seam. The opacity stays as it is.
export function convolvePixels(data, width, height, kernel) {
  const out = new Uint8ClampedArray(data), side = Math.sqrt(kernel.length), reach = (side - 1) / 2;
  const used = [...kernel.keys()].filter(i => kernel[i]), count = used.length;
  const weights = Float64Array.from(used, i => kernel[i]);
  const across = Int32Array.from(used, i => i % side - reach), down = Int32Array.from(used, i => Math.floor(i / side) - reach);
  const steps = Int32Array.from(used, (_, n) => (down[n] * width + across[n]) * 4); // to the neighbor, away from the border
  for (let y = 0, at = 0; y < height; y++) for (let x = 0; x < width; x++, at += 4) {
    if (!data[at + 3]) continue;
    const inside = x >= reach && y >= reach && x < width - reach && y < height - reach;
    let red = 0, green = 0, blue = 0;
    for (let n = 0; n < count; n++) {
      let from = at + steps[n];
      if (!inside) from = (Math.min(height - 1, Math.max(0, y + down[n])) * width + Math.min(width - 1, Math.max(0, x + across[n]))) * 4;
      const weight = weights[n];
      if (data[from + 3] === 255) { red += data[from] * weight; green += data[from + 1] * weight; blue += data[from + 2] * weight; continue; }
      const share = data[from + 3] / 255;
      red += (data[at] + (data[from] - data[at]) * share) * weight;
      green += (data[at + 1] + (data[from + 1] - data[at + 1]) * share) * weight;
      blue += (data[at + 2] + (data[from + 2] - data[at + 2]) * share) * weight;
    }
    out[at] = red; out[at + 1] = green; out[at + 2] = blue;
  }
  return out;
}

// Keeps `levels` steps of each color in place. Black and white stay what they are.
export function posterizePixels(data, levels = 5) {
  const steps = Uint8ClampedArray.from({ length: 256 }, (_, value) => Math.round(value / 255 * (levels - 1)) * 255 / (levels - 1));
  for (let i = 0; i < data.length; i += 4) for (let c = i; c < i + 3; c++) data[c] = steps[data[c]];
  return data;
}

// The pixels that are connected with the one at x, y and have a similar color, as a 1 for each of them. `allowed` are
// the RGBA bytes of a mask that the search does not leave.
export function similarPixels(data, width, height, x, y, tolerance, allowed = null) {
  const found = new Uint8Array(width * height), first = y * width + x;
  const [red, green, blue, alpha] = data.subarray(first * 4, first * 4 + 4), most = tolerance * tolerance * 3;
  const fits = pixel => {
    const i = pixel * 4;
    if (found[pixel] || (allowed && !allowed[i + 3])) return false;
    return (data[i] - red) ** 2 + (data[i + 1] - green) ** 2 + (data[i + 2] - blue) ** 2 + (data[i + 3] - alpha) ** 2 <= most;
  };
  const open = [first]; // one pixel of each row part that is still to be looked at
  while (open.length) {
    const pixel = open.pop();
    if (!fits(pixel)) continue;
    const row = pixel - pixel % width;
    let left = pixel, right = pixel;
    while (left > row && fits(left - 1)) left--;
    while (right < row + width - 1 && fits(right + 1)) right++;
    found.fill(1, left, right + 1);
    for (const step of [-width, width]) {
      if (left + step < 0 || left + step >= found.length) continue;
      for (let i = left + step, before = false; i <= right + step; i++) {
        const now = fits(i);
        if (now && !before) open.push(i);
        before = now;
      }
    }
  }
  return found;
}

// Gives cells without a value one that runs smoothly between those that have one. Three numbers per cell.
function fillSmoothly(values, known, width, height) {
  if (!known.includes(0) || width * height < 2) return;
  const wide = Math.ceil(width / 2), high = Math.ceil(height / 2);
  const coarse = new Float32Array(wide * high * 3), counts = new Uint8Array(wide * high);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
    if (!known[i]) continue;
    const to = (y >> 1) * wide + (x >> 1);
    counts[to]++;
    for (let c = 0; c < 3; c++) coarse[to * 3 + c] += values[i * 3 + c];
  }
  for (let i = 0; i < counts.length; i++) if (counts[i]) for (let c = 0; c < 3; c++) coarse[i * 3 + c] /= counts[i];
  fillSmoothly(coarse, counts, wide, high);
  const open = [];
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
    if (known[i]) continue;
    open.push(i);
    const from = (y >> 1) * wide + (x >> 1);
    for (let c = 0; c < 3; c++) values[i * 3 + c] = coarse[from * 3 + c];
  }
  // Each cell becomes the mean of its neighbors, over and over. The start values are close, so a few rounds will do.
  for (let round = 0; round < 24; round++) for (let n = 0; n < open.length; n++) {
    const i = open[round % 2 ? open.length - 1 - n : n], x = i % width;
    const a = x ? i - 1 : i, b = x < width - 1 ? i + 1 : i, top = i >= width ? i - width : i, below = i + width < known.length ? i + width : i;
    for (let c = 0; c < 3; c++) values[i * 3 + c] = (values[a * 3 + c] + values[b * 3 + c] + values[top * 3 + c] + values[below * 3 + c]) / 4;
  }
}
// Joins a piece of a brush stroke with the stroke so far. `cover` has one byte for each pixel of a picture that is `width`
// wide: how much the brush covers it. `piece` are the RGBA bytes of the rectangle { x, y, w, h } in it, of which only the
// opacity counts. In both the larger value stays, so it does not matter how often pieces overlap. Returns whether `cover` grew.
export function joinCover(cover, width, { x, y, w, h }, piece) {
  let grew = false;
  for (let row = y, i = 3; row < y + h; row++) for (let at = row * width + x, end = at + w; at < end; at++, i += 4) {
    if (piece[i] > cover[at]) { cover[at] = piece[i]; grew = true; } else piece[i] = cover[at];
  }
  return grew;
}
// Paints on RGBA bytes with a brush. The opacity of `cover` is how much the brush covers each pixel, and `ink` holds the
// colors to paint with, one for each pixel, which can be half transparent. Without `ink` the brush erases. Returns new bytes.
export function paintPixels(before, ink, cover) {
  const out = new Uint8ClampedArray(before);
  for (let i = 0; i < out.length; i += 4) {
    if (!cover[i + 3]) continue;
    if (cover[i + 3] === 255 && (!ink || ink[i + 3] === 255)) {
      if (ink) { out[i] = ink[i]; out[i + 1] = ink[i + 1]; out[i + 2] = ink[i + 2]; }
      out[i + 3] = ink ? 255 : 0;
      continue;
    }
    const share = cover[i + 3] / 255 * (ink ? ink[i + 3] / 255 : 1);
    if (!share) continue;
    const kept = before[i + 3] * (1 - share), added = ink ? 255 * share : 0;
    if (added) for (let c = i; c < i + 3; c++) out[c] = (before[c] * kept + ink[c] * added) / (kept + added);
    out[i + 3] = kept + added;
  }
  return out;
}

// What a healing brush leaves: the texture of `source` with the light and color that `before` has around the painted
// spot. Both are RGBA bytes, `painted` as well, of which only the opacity counts. Returns new bytes.
// The difference between both pictures is known around the spot and runs smoothly through it.
export function healPixels(before, source, painted, width, height, cells = 400000) {
  const size = Math.max(1, Math.ceil(Math.sqrt(width * height / cells))); // of a cell, in pixels: a large spot needs no fine ones
  const wide = Math.ceil(width / size), high = Math.ceil(height / size);
  const change = new Float32Array(wide * high * 3), counts = new Uint32Array(wide * high);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) {
    if (painted[i + 3] || !before[i + 3] || !source[i + 3]) continue;
    const cell = Math.floor(y / size) * wide + Math.floor(x / size);
    counts[cell]++;
    for (let c = 0; c < 3; c++) change[cell * 3 + c] += before[i + c] - source[i + c];
  }
  for (let i = 0; i < counts.length; i++) if (counts[i]) for (let c = 0; c < 3; c++) change[i * 3 + c] /= counts[i];
  fillSmoothly(change, Uint8Array.from(counts, count => count ? 1 : 0), wide, high);
  const out = new Uint8ClampedArray(before);
  // The two cells around each place along a side, and the share of the second one
  const cellsAlong = (length, count) => {
    const places = Float64Array.from({ length }, (_, at) => Math.min(count - 1, Math.max(0, (at + 0.5) / size - 0.5)));
    return { first: Int32Array.from(places, Math.floor), second: Int32Array.from(places, place => Math.min(count - 1, Math.floor(place) + 1)), share: places.map(place => place % 1) };
  };
  const columns = cellsAlong(width, wide), rows = cellsAlong(height, high);
  for (let y = 0, i = 0; y < height; y++) {
    const top = rows.first[y] * wide, below = rows.second[y] * wide, down = rows.share[y];
    for (let x = 0; x < width; x++, i += 4) {
      const share = painted[i + 3] / 255 * source[i + 3] / 255;
      if (!share) continue;
      const left = columns.first[x], right = columns.second[x], across = columns.share[x], kept = before[i + 3] * (1 - share), added = 255 * share;
      const mean = (row, c) => change[(row + left) * 3 + c] * (1 - across) + change[(row + right) * 3 + c] * across;
      for (let c = 0; c < 3; c++) {
        const healed = Math.min(255, Math.max(0, source[i + c] + mean(top, c) * (1 - down) + mean(below, c) * down));
        out[i + c] = (before[i + c] * kept + healed * added) / (kept + added);
      }
      out[i + 3] = kept + added;
    }
  }
  return out;
}
