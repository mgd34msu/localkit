// Tells pages of text, icons and other small content on a plain ground apart. Such pictures are so alike in their large
// areas that a perceptual hash of 64 bits calls all of them duplicates. No page access.

const GRID = 64;
// A ground may shade by SHADE, as in a soft gradient or the noise of JPEG. Such differences are no content. Where the
// strength of content is measured, only differences of up to NOISE are left out, so that thin pale lines still count.
const SHADE = 16, NOISE = 8;
// Up to this share of the content can lie elsewhere after another size or compression.
const TOLERANCE = .15;
// A date, a shop name or a page number covers at most this share of the picture, lies in this share of its side, and is
// this share of the side away from the rest.
const MARK = .03, EDGE = .15, GAP = .005;
// The dark border of a scan and letters that the edge cuts lie within this share of the sides.
const RIM = .1;

// The content of a picture in front of its plain ground, for compareContent(): { solid, views }. `solid` says that the
// content has a large filled part, as a photo of an object has. The first view is all of the content, the others leave out
// a small mark at a side. Each is { box, wide, high, cells, rest }: `box` is where it lies, as shares of the width and
// height, `wide` and `high` its size in pixels, `cells` how much each of 64 × 64 parts of the box differs from the ground,
// and `rest` which share of the content is left out. What touches an edge and lies at the rim, such as the dark border of a
// scan, is no content unless there is nothing else. `blank` says that the picture shows nothing but its ground, whose
// brightness is `ground`, and `strongest` how much anything differs from it. `whole` is a view of the
// whole picture if anything touches an edge. Null for pictures without a plain ground, such
// as photos. `data` holds RGBA bytes. Transparent parts count as white.
export function contentOnPlain({ data, width, height }) {
  const light = new Uint8Array(width * height), counts = new Uint32Array(256);
  for (let i = 0; i < light.length; i++) {
    const at = i * 4, alpha = data[at + 3] / 255;
    counts[light[i] = Math.round(alpha * (.299 * data[at] + .587 * data[at + 1] + .114 * data[at + 2]) + 255 * (1 - alpha))]++;
  }
  // The most common brightness, with the noise that JPEG leaves around it.
  let ground = 0, most = 0;
  for (let value = 0; value < 256; value++) {
    const near = counts.subarray(Math.max(0, value - 8), value + 9).reduce((sum, count) => sum + count, 0);
    if (near > most) { most = near; ground = value; }
  }
  if (most < light.length / 2) return null;
  const strongestOf = () => counts.reduce((strongest, count, value) => count ? Math.max(strongest, Math.abs(value - ground)) : strongest, 0);
  let strongest = strongestOf();
  if (strongest <= SHADE) return { blank: true, solid: false, ground, strongest, views: [] };
  const border = rimParts(light, width, height, ground);
  let cutOff = border.length > 0;
  if (cutOff && border.length < border.content) {
    for (const i of border) { counts[light[i]]--; counts[light[i] = ground]++; }
    strongest = strongestOf();
  }
  // What lies in a part of the picture and differs from the ground by more than `limit`: its box, and how many of its
  // pixels each row and column has.
  const contentIn = ([left, top, right, bottom], limit) => {
    const rows = new Uint32Array(height), columns = new Uint32Array(width);
    let count = 0;
    for (let y = top; y < bottom; y++) for (let x = left, i = y * width + left; x < right; x++, i++) {
      if (Math.abs(light[i] - ground) > limit) { rows[y]++; columns[x]++; count++; }
    }
    const some = value => value > 0;
    return { limit, rows, columns, count, box: count && [columns.findIndex(some), rows.findIndex(some), columns.findLastIndex(some) + 1, rows.findLastIndex(some) + 1] };
  };
  const allOver = limit => {
    const all = contentIn([0, 0, width, height], limit);
    return { ...all, inside: all.box[0] && all.box[1] && all.box[2] < width && all.box[3] < height };
  };
  const all = allOver(Math.max(SHADE, strongest * .3));
  cutOff ||= !all.inside;

  // The content without what lies at one side, or null if that is no small mark with empty ground before the rest.
  const withoutMark = (from, side) => {
    const lines = side % 2 ? from.rows : from.columns, first = from.box[side % 2], last = from.box[side % 2 + 2];
    const gap = Math.max(2, Math.ceil(lines.length * GAP)), step = side < 2 ? 1 : -1;
    let empty = 0, at = side < 2 ? first : last - 1;
    for (; at >= first && at < last && empty < gap; at += step) empty = lines[at] ? 0 : empty + 1;
    if (empty < gap || (side < 2 ? at : lines.length - at) > lines.length * EDGE) return null;
    const mark = [...from.box], others = [...from.box];
    mark[(side + 2) % 4] = others[side] = side < 2 ? at : at + 1;
    const { box } = contentIn(mark, from.limit);
    return (box[2] - box[0]) * (box[3] - box[1]) > MARK * light.length ? null : contentIn(others, from.limit);
  };
  const found = [];
  const add = (part, whole) => { if (part && !found.some(({ box }) => box.every((edge, i) => edge === part.box[i]))) found.push({ box: part.box, rest: 1 - part.count / whole.count }); };
  const addAll = whole => {
    add(whole, whole);
    for (let side = 0; side < 4; side++) add(withoutMark(whole, side), whole);
    for (const side of [0, 1]) {
      const others = withoutMark(whole, side);
      add(others && withoutMark(others, side + 2), whole);
    }
  };
  addAll(all);
  // A black date on a pale picture must not hide the rest.
  const pale = all.limit > SHADE && allOver(SHADE);
  if (pale?.inside && pale.box.some((edge, i) => Math.abs(edge - all.box[i]) > .05 * (i % 2 ? height : width))) addAll(pale);
  // Content that fills much of the picture is also compared where it lies in the whole of it. A mark at its rim or faint
  // ends of lines then do not move the rest.
  const frame = { box: [0, 0, width, height], rest: 0 };
  if (all.box[2] - all.box[0] > width / 2 && all.box[3] - all.box[1] > height / 2) found.push(frame);

  // How much the pixels above and to the left of a point differ from the ground, all together. Between two pixels this
  // grows evenly, so that a pixel is shared among the cells that it lies in.
  const line = width + 1, sums = new Float64Array(line * (height + 1));
  for (let y = 0, i = 0; y < height; y++) for (let x = 0, row = 0; x < width; x++, i++) {
    row += Math.max(0, Math.abs(light[i] - ground) - NOISE);
    sums[(y + 1) * line + x + 1] = sums[y * line + x + 1] + row;
  }
  const view = ({ box: [left, top, right, bottom], rest }) => {
    const wide = right - left, high = bottom - top, cells = new Float32Array(GRID * GRID);
    let above = new Float64Array(GRID + 1);
    for (let row = 0; row <= GRID; row++) {
      const y = top + row * high / GRID, from = Math.floor(y) * line, to = Math.ceil(y) * line, down = y % 1;
      const below = above.map((_, column) => {
        const x = left + column * wide / GRID, first = Math.floor(x), last = Math.ceil(x), across = x % 1;
        return (sums[from + first] * (1 - across) + sums[from + last] * across) * (1 - down) + (sums[to + first] * (1 - across) + sums[to + last] * across) * down;
      });
      for (let column = 0; row && column < GRID; column++) cells[(row - 1) * GRID + column] = below[column + 1] - below[column] - above[column + 1] + above[column];
      above = below;
    }
    return { box: [left / width, top / height, right / width, bottom / height], wide, high, cells, rest };
  };
  return { solid: hasFilledPart(light, width, height, ground), ground, strongest, views: found.map(view), ...cutOff && { whole: view(frame) } };
}
// The places of all pixels that belong to parts which touch an edge and lie wholly at the rim. `content` counts all
// pixels that differ from the ground.
function rimParts(light, width, height, ground) {
  const deep = Math.max(2, Math.floor(width * RIM)), high = Math.max(2, Math.floor(height * RIM)), seen = new Uint8Array(light.length), found = [];
  const differs = i => Math.abs(light[i] - ground) > SHADE;
  const collect = start => {
    if (seen[start] || !differs(start)) return;
    const part = [start];
    let atRim = true;
    seen[start] = 1;
    const visit = i => { if (!seen[i] && differs(i)) { seen[i] = 1; part.push(i); } };
    for (let at = 0; at < part.length; at++) {
      const i = part[at], x = i % width, y = (i - x) / width;
      atRim &&= x < deep || x >= width - deep || y < high || y >= height - high;
      if (x) visit(i - 1);
      if (x < width - 1) visit(i + 1);
      if (y) visit(i - width);
      if (y < height - 1) visit(i + width);
    }
    if (atRim) for (const i of part) found.push(i);
  };
  for (let x = 0; x < width; x++) { collect(x); collect((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { collect(y * width); collect(y * width + width - 1); }
  found.content = light.reduce((sum, value) => sum + (Math.abs(value - ground) > SHADE), 0);
  return found;
}
// Whether at least 3 × 3 of the 8 × 8 parts of a picture are mostly covered. The hash sees enough of such content.
function hasFilledPart(light, width, height, ground) {
  const covered = new Uint32Array(64), sizes = new Uint32Array(64), columns = Uint8Array.from({ length: width }, (_, x) => x * 8 / width);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0, row = Math.floor(y * 8 / height) * 8; x < width; x++, i++) {
    const part = row + columns[x];
    sizes[part]++;
    if (Math.abs(light[i] - ground) > SHADE) covered[part]++;
  }
  const parts = [...covered.keys()].filter(part => covered[part] > sizes[part] / 2);
  return parts.length > 6 && new Set(parts.map(part => part % 8)).size > 2 && new Set(parts.map(part => part >> 3)).size > 2;
}

// How many cells become one, so that each is at least three pixels wide in the smaller picture.
function merged(pixels) {
  let step = 1;
  while (step < 8 && pixels * step < GRID * 3) step *= 2;
  return step;
}
// The cells of a view for one such pair of steps, as shares of their sum. They are kept, because every picture is compared
// with many others.
function merge(view, across, down) {
  const kept = view.merged ??= new Map(), key = across * 16 + down;
  if (kept.has(key)) return kept.get(key);
  const wide = GRID / across, sums = new Float32Array(wide * GRID / down);
  view.cells.forEach((value, i) => { sums[Math.floor(Math.floor(i / GRID) / down) * wide + Math.floor(i % GRID / across)] += value; });
  const total = sums.reduce((sum, value) => sum + value, 0);
  kept.set(key, sums.map(value => value / total));
  return kept.get(key);
}
// Whether two views lie in the same place, or in a place that a margin cut off or added explains: then no margin of one
// picture is wider than in the other one, measured by the size of the content. `least` is the smallest share of the
// width and height that can be left.
function samePlace({ box: a }, { box: b }, least) {
  if (a.every((edge, i) => Math.abs(edge - b[i]) <= .05)) return true;
  const sizes = [0, 1].map(i => [a[i + 2] - a[i], b[i + 2] - b[i]]);
  if (sizes.some(([one, other]) => Math.min(one, other) < least * Math.max(one, other))) return false;
  const wider = [0, 1, 2, 3].map(i => {
    const [one, other] = sizes[i % 2], margin = box => i < 2 ? box[i] : 1 - box[i];
    return (margin(a) / one - margin(b) / other) * Math.min(one, other);
  });
  return wider.every(more => more < .02) || wider.every(more => more > -.02);
}
// Whether less than the share `limit` of the content of one view lies elsewhere in the other one.
function sameShape(a, b, limit, exact) {
  const wide = Math.min(a.wide, b.wide), high = Math.min(a.high, b.high);
  if (Math.min(wide, high) < 12) {
    if (exact) return false;
    // Content of a few pixels has no shape to compare, only a size.
    return [0, 1].every(i => {
      const [one, other] = [a, b].map(({ box }) => box[i + 2] - box[i]), pixels = i ? [one / a.high, other / b.high] : [one / a.wide, other / b.wide];
      return Math.abs(one - other) <= .15 * Math.max(one, other) + 2 * Math.max(...pixels);
    });
  }
  const across = merged(wide), down = merged(high), first = merge(a, across, down), second = merge(b, across, down);
  let apart = 0;
  for (let i = 0; i < first.length; i++) {
    apart += Math.abs(first[i] - second[i]);
    if (!(apart / 2 < limit)) return false;
  }
  return true;
}
// Adds up cells from the corner, for cropped().
function cellSums({ cells }) {
  const line = GRID + 1, sums = new Float64Array(line * line);
  for (let y = 0; y < GRID; y++) for (let x = 0, row = 0; x < GRID; x++) sums[(y + 1) * line + x + 1] = sums[y * line + x + 1] + (row += cells[y * GRID + x]);
  return sums;
}
// The shares of size × size parts after `less` cells are cut off at the left, top, right and bottom.
function cropped(sums, [left, top, right, bottom], size) {
  const line = GRID + 1, corners = size + 1, wide = (GRID - left - right) / size, high = (GRID - top - bottom) / size;
  const grid = Float64Array.from({ length: corners * corners }, (_, i) => {
    const x = left + i % corners * wide, y = top + Math.floor(i / corners) * high, column = Math.min(GRID - 1, Math.floor(x)), row = Math.min(GRID - 1, Math.floor(y));
    const at = row * line + column, across = x - column, down = y - row;
    return (sums[at] * (1 - across) + sums[at + 1] * across) * (1 - down) + (sums[at + line] * (1 - across) + sums[at + line + 1] * across) * down;
  });
  const total = grid.at(-1) - grid[size] - grid[size * corners] + grid[0];
  return Float64Array.from({ length: size * size }, (_, i) => {
    const at = i + Math.floor(i / size);
    return (grid[at + corners + 1] - grid[at + corners] - grid[at + 1] + grid[at]) / total;
  });
}
// Whether one whole picture is the other one with up to 6 % cut off at each side. The strips are found step by step,
// first with 16 × 16 large parts and then with finer ones. Copies then differ by .04 to .17, and much less than without the
// strips. Pages with some lines in common differ by .12 or more, and the strips make little difference to them.
function isCrop(a, b) {
  const from = a.sums ??= cellSums(a), to = b.sums ??= cellSums(b);
  let best = [0, 0, 0, 0], apart, wanted;
  const differs = strips => cropped(from, strips, Math.sqrt(wanted.length)).reduce((sum, share, i) => sum + Math.abs(share - wanted[i]), 0) / 2;
  for (const [size, step] of [[16, 2], [16, 1], [32, .5], [32, .25]]) {
    wanted = cropped(to, [0, 0, 0, 0], size);
    apart = differs(best);
    for (let round = 0, moved = true; round < 4 && moved; round++) {
      moved = false;
      for (const sides of [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1], [1, 0, -1, 0], [0, 1, 0, -1]]) for (const by of [step, -step]) {
        const strips = best.map((strip, i) => strip + by * sides[i]);
        if (strips.some(strip => strip < 0 || strip > 4)) continue;
        const now = differs(strips);
        if (now < apart) { apart = now; best = strips; moved = true; }
      }
    }
    if (!(apart < .4)) return false;
  }
  return apart < .15 && apart < .6 * differs([0, 0, 0, 0]);
}
// Compares two results of contentOnPlain(): -1 when the pictures show different content, 0 when only the hash can tell,
// and 1 when they show the same object, even if a margin cut off has changed the hash. Another size, stronger
// compression, other brightness and contrast or a small mark such as a date do not matter. With `exact`, for pictures whose
// hashes differ, text and drawings count as the same too when their content is as equal as that of such an object.
export function compareContent(a, b, exact = false) {
  // A blank page is like other blank pages only. A picture can be so faint that its copy counts as blank.
  if (a.blank || b.blank) return Math.abs(a.ground - b.ground) <= 3 * SHADE && Math.max(a.strongest, b.strongest) <= SHADE * 1.5 ? 0 : -1;
  const solid = a.solid && b.solid, close = solid || exact;
  for (const first of a.views) for (const second of b.views) {
    // One picture has the mark and the other one does not, or both have marks that are small beside the rest.
    if (first.rest && second.rest && Math.max(first.rest, second.rest) > .1 || !samePlace(first, second, close ? .75 : .85)) continue;
    if (sameShape(first, second, close ? .05 : TOLERANCE, exact && !solid)) return close ? 1 : 0;
  }
  if (solid) return 0;
  // An edge cuts such content, so its box says nothing about where the rest lies.
  if (!a.whole && !b.whole) return -1;
  const [first, second] = [a, b].map(({ views, whole }) => whole ?? views.find(({ box }) => box.join() === '0,0,1,1'));
  return first && second && (isCrop(first, second) || isCrop(second, first)) ? 0 : -1;
}
