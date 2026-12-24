// Straightening a four-cornered part of a picture into a rectangle. Works on plain RGBA bytes, no page access.
// Corners are [x, y] in pixels, measured from the outer edge of the picture, in the order top left, top right,
// bottom right, bottom left. The full picture is [0, 0], [width, 0], [width, height], [0, height].

// The size of the straightened rectangle. Above `limit`, both sides shrink by the same factor.
export function cornerSize(corners, limit = Infinity) {
  const edge = (a, b) => Math.hypot(corners[a][0] - corners[b][0], corners[a][1] - corners[b][1]);
  const width = (edge(0, 1) + edge(3, 2)) / 2, height = (edge(0, 3) + edge(1, 2)) / 2;
  const factor = Math.min(1, limit / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)), factor };
}

function solve(rows) {
  const size = rows.length;
  for (let col = 0; col < size; col++) {
    let pivot = col;
    for (let r = col + 1; r < size; r++) if (Math.abs(rows[r][col]) > Math.abs(rows[pivot][col])) pivot = r;
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    for (let r = 0; r < size; r++) {
      if (r === col) continue;
      const factor = rows[r][col] / rows[col][col];
      for (let c = col; c <= size; c++) rows[r][c] -= factor * rows[col][c];
    }
  }
  return rows.map((row, i) => row[size] / row[i]);
}
// The eight numbers that turn a position in the rectangle into one in the picture.
export function cornerMap(corners, width, height) {
  const turns = corners.map(([x, y], i) => {
    const [bx, by] = corners[(i + 1) % 4], [cx, cy] = corners[(i + 2) % 4];
    return (bx - x) * (cy - by) - (by - y) * (cx - bx);
  });
  if (!turns.every(turn => turn > 1e-6) && !turns.every(turn => turn < -1e-6)) throw new Error('The four corners do not form a usable shape. Enter them in this order: top left, top right, bottom right, bottom left.');
  return solve([[0, 0], [width, 0], [width, height], [0, height]].flatMap(([x, y], i) => {
    const [sx, sy] = corners[i];
    return [[x, y, 1, 0, 0, 0, -sx * x, -sx * y, sx], [0, 0, 0, x, y, 1, -sy * x, -sy * y, sy]];
  }));
}

// Returns the RGBA bytes of the rectangle. `source` is { data, width, height } as from getImageData().
export function straighten(source, corners, width, height) {
  const h = cornerMap(corners, width, height);
  const { data, width: across, height: down } = source;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, to = 0; y < height; y++) for (let x = 0; x < width; x++, to += 4) {
    const px = x + .5, py = y + .5, scale = h[6] * px + h[7] * py + 1;
    // Half a pixel back, because the color of a pixel belongs to its middle.
    const sx = Math.min(across - 1, Math.max(0, (h[0] * px + h[1] * py + h[2]) / scale - .5));
    const sy = Math.min(down - 1, Math.max(0, (h[3] * px + h[4] * py + h[5]) / scale - .5));
    const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
    const a = (y0 * across + x0) * 4, b = x0 + 1 < across ? a + 4 : a;
    const below = y0 + 1 < down ? across * 4 : 0;
    // Transparent pixels add no color.
    const wa = (1 - fx) * (1 - fy) * data[a + 3], wb = fx * (1 - fy) * data[b + 3];
    const wc = (1 - fx) * fy * data[a + below + 3], wd = fx * fy * data[b + below + 3];
    const alpha = wa + wb + wc + wd;
    if (alpha) for (let c = 0; c < 3; c++) out[to + c] = (data[a + c] * wa + data[b + c] * wb + data[a + below + c] * wc + data[b + below + c] * wd) / alpha;
    out[to + 3] = alpha;
  }
  return out;
}
