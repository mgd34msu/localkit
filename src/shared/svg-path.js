// Path data of SVG files as lists of points that a program can edit, and the geometry that goes with it. No page access.
//
// A point is { x, y } and stands for the line that leads to it, or with c1 and c2 for the curve that leads to it. A point
// with `move` begins a further part. In a closed path every part goes back to its first point, whose c1 and c2 describe
// that last curve. A part whose first point has `open` does not.
//
// A matrix is a list [a, b, c, d, e, f] as in SVG: x' = ax + cy + e, y' = bx + dy + f.
export const IDENTITY = [1, 0, 0, 1, 0, 0];
export const multiply = ([a, b, c, d, e, f], [g, h, i, j, k, l]) => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
export const mapped = ([a, b, c, d, e, f], x, y) => ({ x: a * x + c * y + e, y: b * x + d * y + f });
export const rounded = (value, digits = 2) => { const scale = 10 ** digits; return Math.round(value * scale) / scale; };
// The box around a box that was moved, scaled or turned.
export function mappedBox(m, { x, y, w, h }) {
  const [a, b, c, d] = [mapped(m, x, y), mapped(m, x + w, y), mapped(m, x + w, y + h), mapped(m, x, y + h)];
  const left = Math.min(a.x, b.x, c.x, d.x), top = Math.min(a.y, b.y, c.y, d.y);
  return { x: left, y: top, w: Math.max(a.x, b.x, c.x, d.x) - left, h: Math.max(a.y, b.y, c.y, d.y) - top };
}

// Reads numbers one after the other: '1.5.5-3e2' holds 1.5, .5 and -300. next() returns NaN when there is none.
function numberReader(text) {
  let at = 0;
  let comma = false; // One comma may stand between two numbers, and none behind a letter.
  const isDigit = code => code >= 48 && code <= 57;
  const skip = () => {
    for (; ; at++) {
      const code = text.charCodeAt(at);
      if (code === 44 && !comma) comma = true;
      else if (code !== 32 && !(code >= 9 && code <= 13)) return code;
    }
  };
  return {
    skip,
    take(isLetter = false) { comma = isLetter; return text[at++]; },
    next() {
      let code = skip();
      const from = at, negative = code === 45;
      if (negative || code === 43) code = text.charCodeAt(++at);
      let value = 0, count = 0, places = 0;
      for (; isDigit(code); count++) { value = value * 10 + code - 48; code = text.charCodeAt(++at); }
      if (code === 46) {
        code = text.charCodeAt(++at);
        if (!isDigit(code)) count = 0; // Browsers do not read '5.' as a number.
        for (; isDigit(code); count++, places++) { value = value * 10 + code - 48; code = text.charCodeAt(++at); }
      }
      if (!count) { at = from; return NaN; }
      const end = at;
      if ((code === 101 || code === 69) && at + 1 < text.length) {
        code = text.charCodeAt(++at);
        if (code === 45 || code === 43) code = text.charCodeAt(++at);
        if (!isDigit(code)) { at = from; return NaN; }
        while (isDigit(code)) code = text.charCodeAt(++at);
      }
      comma = false;
      if (at > end || count > 15) return Number(text.slice(from, at));
      value /= 10 ** places;
      return negative ? -value : value;
    },
  };
}
// The numbers of a list such as the points of a polygon or a viewBox, up to the first mistake.
export function numbersIn(text) {
  const reader = numberReader(String(text ?? '')), list = [];
  for (let value; !Number.isNaN(value = reader.next());) list.push(value);
  return list;
}

// The curves of an arc, each at most a quarter of the ellipse, which is how browsers draw them.
function arcPoints(x1, y1, rx, ry, turn, large, sweep, x2, y2) {
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (!rx || !ry || (x1 === x2 && y1 === y2)) return [{ x: x2, y: y2 }];
  const phi = turn * Math.PI / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  // The end points in a space where the ellipse is a circle with radius 1.
  const flat = (x, y) => [(cos * x + sin * y) / rx, (cos * y - sin * x) / ry];
  let [ax, ay] = flat(x1, y1), [bx, by] = flat(x2, y2);
  const apart = Math.hypot(bx - ax, by - ay);
  if (apart > 2) { // The ellipse is too small to reach both ends and grows until it does.
    const grow = apart / 2;
    rx *= grow; ry *= grow; ax /= grow; ay /= grow; bx /= grow; by /= grow;
  }
  const half = Math.min(1, Math.hypot(bx - ax, by - ay) / 2);
  const away = Math.sqrt(1 - half * half) / (half * 2) * (large === sweep ? -1 : 1);
  const cx = (ax + bx) / 2 - away * (by - ay), cy = (ay + by) / 2 + away * (bx - ax);
  const from = Math.atan2(ay - cy, ax - cx);
  let angle = Math.atan2(by - cy, bx - cx) - from;
  if (sweep && angle < 0) angle += Math.PI * 2; else if (!sweep && angle > 0) angle -= Math.PI * 2;
  const count = Math.max(1, Math.ceil(Math.abs(angle) / (Math.PI / 2) - 1e-3)), step = angle / count, reach = 4 / 3 * Math.tan(step / 4);
  const out = (x, y) => ({ x: cos * x * rx - sin * y * ry, y: sin * x * rx + cos * y * ry });
  return Array.from({ length: count }, (_, i) => {
    const a = from + step * i, b = a + step;
    const point = i === count - 1 ? { x: x2, y: y2 } : out(cx + Math.cos(b), cy + Math.sin(b));
    point.c1 = out(cx + Math.cos(a) - reach * Math.sin(a), cy + Math.sin(a) + reach * Math.cos(a));
    point.c2 = out(cx + Math.cos(b) + reach * Math.sin(b), cy + Math.sin(b) - reach * Math.cos(b));
    return point;
  });
}

const COUNTS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
// Reads path data into { points, closed }. Like browsers it stops at the first mistake and keeps what comes before.
export function readPath(d) {
  const reader = numberReader(String(d ?? '')), points = [], parts = [];
  let x = 0, y = 0, startX = 0, startY = 0; // where the pen is, and where its part began
  let first = -1; // index of the first point of the part that is being read, or -1 after it ended
  let before = '', handleX = 0, handleY = 0; // the last command and its control point, which S and T mirror
  const end = isClosed => {
    if (first < 0) return;
    const start = points[first], last = points.at(-1), size = Math.abs(startX) + Math.abs(startY) + 1;
    // Many programs draw back to the first point and close the path then. That would be two points in one place.
    if (isClosed && points.length - first > 1 && Math.abs(last.x - start.x) + Math.abs(last.y - start.y) < size * 1e-9) {
      if (last.c1) Object.assign(start, { c1: last.c1, c2: last.c2 });
      if (last.c1 || points.length - first > 2) points.pop();
    }
    if (!isClosed && points.length - first === 1) points.length = first; // a move that draws nothing
    else parts.push({ start, isClosed });
    first = -1;
  };
  const add = point => {
    if (first < 0) { first = points.length; points.push({ x: startX, y: startY }); }
    points.push(point);
    x = point.x; y = point.y;
  };
  const values = new Array(7);
  for (let command = '', name = ''; ;) {
    const code = reader.skip();
    if (Number.isNaN(code)) break;
    if (code > 57) {
      command = reader.take(true);
      name = command.toUpperCase();
      if (!(name in COUNTS) || (!before && name !== 'M')) break;
      if (name === 'Z') {
        if (first < 0) { first = points.length; points.push({ x: startX, y: startY }); }
        end(true);
        x = startX; y = startY;
        before = 'Z';
        command = '';
        continue;
      }
    } else if (!command) break;
    const done = name, relative = name !== command, count = COUNTS[name];
    let i = 0;
    for (; i < count; i++) {
      if (name === 'A' && (i === 3 || i === 4)) { // The flags are one digit each, often without a space behind it.
        const flag = reader.skip();
        if (flag !== 48 && flag !== 49) break;
        values[i] = Number(reader.take());
      } else if (Number.isNaN(values[i] = reader.next())) break;
    }
    if (i < count) break;
    const [a, b, c, e] = values, ox = relative ? x : 0, oy = relative ? y : 0;
    if (name === 'M') {
      end(false);
      x = startX = a + ox; y = startY = b + oy;
      first = points.length;
      points.push({ x, y });
      command = relative ? 'l' : 'L'; // More pairs behind a move are lines.
      name = 'L';
    } else if (name === 'L') add({ x: a + ox, y: b + oy });
    else if (name === 'H') add({ x: a + ox, y });
    else if (name === 'V') add({ x, y: a + oy });
    else if (name === 'C' || name === 'S') {
      const smooth = name === 'S', at = smooth ? 0 : 2;
      const c1 = !smooth ? { x: a + ox, y: b + oy } : 'CS'.includes(before) ? { x: 2 * x - handleX, y: 2 * y - handleY } : { x, y };
      const c2 = { x: values[at] + ox, y: values[at + 1] + oy };
      handleX = c2.x; handleY = c2.y;
      add({ x: values[at + 2] + ox, y: values[at + 3] + oy, c1, c2 });
    } else if (name === 'Q' || name === 'T') {
      const mirrored = 'QT'.includes(before);
      const qx = name === 'Q' ? a + ox : mirrored ? 2 * x - handleX : x, qy = name === 'Q' ? b + oy : mirrored ? 2 * y - handleY : y;
      const toX = (name === 'Q' ? c : a) + ox, toY = (name === 'Q' ? e : b) + oy;
      handleX = qx; handleY = qy;
      add({ x: toX, y: toY, c1: { x: x + (qx - x) * 2 / 3, y: y + (qy - y) * 2 / 3 }, c2: { x: toX + (qx - toX) * 2 / 3, y: toY + (qy - toY) * 2 / 3 } });
    } else for (const point of arcPoints(x, y, a, b, c, values[3], values[4], values[5] + ox, values[6] + oy)) add(point);
    before = done;
  }
  end(false);
  const closed = parts.some(({ isClosed }) => isClosed);
  parts.forEach(({ start, isClosed }, index) => {
    if (index) start.move = true;
    if (closed && !isClosed) start.open = true;
  });
  return { points, closed };
}

// The parts of a path: { from, to, closed }, with the index of the first point and of the one behind the last.
export function partsOf(points, closed) {
  const parts = [];
  for (let i = 0; i < points.length; i++) {
    if (i && !points[i].move) continue;
    if (parts.length) parts.at(-1).to = i;
    parts.push({ from: i, to: points.length, closed: Boolean(closed && !points[i].open) });
  }
  return parts;
}
// The segments of a path as pairs of indices: the point where one begins and the point that it leads to.
export const segmentsOf = (points, closed) => partsOf(points, closed).flatMap(part => {
  const pairs = Array.from({ length: part.to - part.from - 1 }, (_, i) => [part.from + i, part.from + i + 1]);
  return part.closed && (pairs.length || points[part.from].c1) ? [...pairs, [part.to - 1, part.from]] : pairs;
});
// The place on a segment at `t` between 0 and 1, and the handles of the two halves that it makes of a curve.
export function pointOn(from, to, t) {
  const mix = (a, b) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  if (!to.c1 || !to.c2) return { ...mix(from, to) };
  const a = mix(from, to.c1), b = mix(to.c1, to.c2), c = mix(to.c2, to), ab = mix(a, b), bc = mix(b, c);
  return { ...mix(ab, bc), before: [a, ab], after: [bc, c] };
}
// A copy of the points with a further one in the middle of a segment.
export function splitSegment(points, [from, to]) {
  const { x, y, before, after } = pointOn(points[from], points[to], .5), list = [...points];
  if (after) list[to] = { ...list[to], c1: after[0], c2: after[1] };
  list.splice(from + 1, 0, { x, y, ...before ? { c1: before[0], c2: before[1] } : {} });
  return list;
}
const placeOf = ({ x, y }) => ({ x, y });
// The points around one of them in its part, as indices, or -1 where the part ends.
function besides(points, closed, index) {
  const part = partsOf(points, closed).find(({ from, to }) => index >= from && index < to);
  return {
    before: index > part.from ? index - 1 : part.closed ? part.to - 1 : -1,
    after: index + 1 < part.to ? index + 1 : part.closed ? part.from : -1,
  };
}
// A copy of the points with one of them in another place. Its two handles go with it: the end of the curve that leads to
// it and the beginning of the next one, which is stored in the next point.
export function movedPoint(points, closed, index, dx, dy) {
  const list = [...points], by = ({ x, y }) => ({ x: x + dx, y: y + dy }), point = points[index], { after } = besides(points, closed, index);
  list[index] = { ...point, ...by(point), ...point.c2 ? { c2: by(point.c2) } : {} };
  if (list[after]?.c1) list[after] = { ...list[after], c1: by(list[after].c1) };
  return list;
}
// The handles of all curves as pairs of a point and its handle.
export const handlesOf = (points, closed) => segmentsOf(points, closed).flatMap(([from, to]) => {
  const { c1, c2 } = points[to];
  return c1 && c2 ? [[points[from], c1], [points[to], c2]] : [];
});
// A copy of the points without one of them. The curves beside it become one that leaves and arrives as they did. The next
// point takes over when it was the first of its part.
export function withoutPoint(points, closed, index) {
  const list = [...points], gone = points[index], { before, after } = besides(points, closed, index), next = points[after];
  if (next && (before < 0 || before === after)) { const { c1, c2, ...rest } = next; list[after] = rest; }
  else if (next && (gone.c1 || next.c1)) list[after] = { ...next, c1: gone.c1 ?? placeOf(points[before]), c2: next.c2 ?? placeOf(next) };
  list.splice(index, 1);
  const first = list[index];
  if ((!index || gone.move) && first && !first.move) {
    const { move, open, ...rest } = first;
    list[index] = { ...rest, ...gone.move ? { move: true } : {}, ...gone.open ? { open: true } : {} };
  }
  if (!index && list[0]?.move) { const { move, ...rest } = list[0]; list[0] = rest; }
  return list;
}
// Calls `to` for everything that a path draws, in the words of a canvas: moveTo, lineTo, bezierCurveTo and closePath.
export function tracePath(to, points, closed) {
  const lead = point => point.c1 && point.c2 ? to.bezierCurveTo(point.c1.x, point.c1.y, point.c2.x, point.c2.y, point.x, point.y) : to.lineTo(point.x, point.y);
  for (const part of partsOf(points, closed)) {
    const start = points[part.from];
    to.moveTo(start.x, start.y);
    for (let i = part.from + 1; i < part.to; i++) lead(points[i]);
    if (!part.closed) continue;
    if (start.c1 && start.c2) lead(start);
    to.closePath();
  }
}
// Writes path data.
export function pathText(points, closed, digits = 2) {
  const words = [], n = value => rounded(value, digits);
  tracePath({
    moveTo: (x, y) => words.push(`M${n(x)} ${n(y)}`),
    lineTo: (x, y) => words.push(`L${n(x)} ${n(y)}`),
    bezierCurveTo: (a, b, c, d, x, y) => words.push(`C${n(a)} ${n(b)} ${n(c)} ${n(d)} ${n(x)} ${n(y)}`),
    closePath: () => words.push('Z'),
  }, points, closed);
  return words.join(' ');
}

// Copies of points, moved, scaled or turned.
export function mappedPoints(m, points, digits) {
  const place = digits === undefined ? point => mapped(m, point.x, point.y) : point => { const { x, y } = mapped(m, point.x, point.y); return { x: rounded(x, digits), y: rounded(y, digits) }; };
  return points.map(point => {
    const copy = { ...point, ...place(point) };
    if (point.c1) copy.c1 = place(point.c1);
    if (point.c2) copy.c2 = place(point.c2);
    return copy;
  });
}
// Copies of points whose box has the given width or height. Its left upper corner stays, and what has no width gets none.
export function resizedPoints(points, closed, { w, h }) {
  const box = pathBox(points, closed), [a, d] = [[w, box.w], [h, box.h]].map(([wanted, now]) => wanted === undefined || !now ? 1 : wanted / now);
  return mappedPoints([a, 0, 0, d, box.x * (1 - a), box.y * (1 - d)], points);
}
// The corners of a regular polygon, with the first one at the top.
export const polygonPoints = (cx, cy, r, corners) => Array.from({ length: corners }, (_, i) => {
  const angle = i / corners * Math.PI * 2;
  return { x: cx + r * Math.sin(angle), y: cy - r * Math.cos(angle) };
});
// The smallest and the largest value of a curve between two ends, with one coordinate of its four points.
function reachOf(a, b, c, d) {
  let low = Math.min(a, d), high = Math.max(a, d);
  if (b >= low && b <= high && c >= low && c <= high) return [low, high];
  const p = 3 * (d - 3 * c + 3 * b - a), q = 6 * (c - 2 * b + a), r = 3 * (b - a);
  const root = Math.sqrt(Math.max(0, q * q - 4 * p * r));
  for (const t of Math.abs(p) < 1e-12 ? [-r / q] : [(-q + root) / (2 * p), (-q - root) / (2 * p)]) {
    if (!(t > 0 && t < 1)) continue;
    const s = 1 - t, value = s * s * s * a + 3 * s * s * t * b + 3 * s * t * t * c + t * t * t * d;
    if (value < low) low = value;
    if (value > high) high = value;
  }
  return [low, high];
}
// The box around a path, with all bends of its curves.
export function pathBox(points, closed) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity, atX = 0, atY = 0;
  const reach = (x1, x2, y1, y2) => {
    if (x1 < left) left = x1;
    if (x2 > right) right = x2;
    if (y1 < top) top = y1;
    if (y2 > bottom) bottom = y2;
  };
  const go = (x, y) => { reach(x, x, y, y); atX = x; atY = y; };
  tracePath({
    moveTo: go,
    lineTo: go,
    bezierCurveTo(a, b, c, d, x, y) { reach(...reachOf(atX, a, c, x), ...reachOf(atY, b, d, y)); go(x, y); },
    closePath() {},
  }, points, closed);
  return left > right ? { x: 0, y: 0, w: 0, h: 0 } : { x: left, y: top, w: right - left, h: bottom - top };
}

// The box around the outline of a path, with its ends, and with its corners where they reach further than the line.
export function strokeBox(points, closed, width, { cap = 'butt', join = 'miter', miter = 4, dashed = false } = {}) {
  const half = width / 2;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const add = (x, y, by = 0) => { left = Math.min(left, x - by); right = Math.max(right, x + by); top = Math.min(top, y - by); bottom = Math.max(bottom, y + by); };
  const corner = ({ x, y }, [ax, ay], [bx, by]) => {
    // How far the tip of a corner is away, in halves of the line. Both sides of the lines are in the box already.
    const tip = Math.sqrt(2 / Math.max(1e-12, 1 + ax * bx + ay * by));
    if (join === 'round') add(x, y, half);
    else if (join !== 'bevel' && join !== 'miter') add(x, y, half * Math.max(miter, Math.SQRT2));
    else if (join === 'miter' && tip <= miter * (1 + 1e-9) && tip > 1 + 1e-9) {
      const size = Math.hypot(ax - bx, ay - by);
      add(x + (ax - bx) / size * half * tip, y + (ay - by) / size * half * tip);
    }
  };
  const end = ({ x, y }, [dx, dy]) => {
    if (cap === 'round') add(x, y, half);
    else if (cap === 'square') for (const side of [-half, half]) add(x + dx * half - dy * side, y + dy * half + dx * side);
  };
  for (const part of partsOf(points, closed)) {
    const pairs = Array.from({ length: part.to - part.from - 1 }, (_, i) => [points[part.from + i], points[part.from + i + 1]]), lines = [];
    if (part.closed) pairs.push([points[part.to - 1], points[part.from]]);
    for (const [from, to] of pairs) {
      const places = to.c1 && to.c2 ? [from, to.c1, to.c2, to] : [from, to], last = places.at(-1);
      const next = places.find(({ x, y }) => x !== from.x || y !== from.y), before = places.findLast(({ x, y }) => x !== last.x || y !== last.y);
      if (!next) continue; // It has no length.
      const way = (a, b) => { const size = Math.hypot(b.x - a.x, b.y - a.y); return [(b.x - a.x) / size, (b.y - a.y) / size]; };
      const line = { from, to, start: way(from, next), end: way(before, to) };
      const sides = ({ x, y }, [dx, dy]) => { add(x - dy * half, y + dx * half); add(x + dy * half, y - dx * half); };
      sides(from, line.start);
      sides(to, line.end);
      if (places.length > 2) {
        // The outline reaches furthest where the curve does, or at one of many places when the curve is tighter than the line.
        const bends = ['x', 'y'].flatMap(key => {
          const [a, b, c, d] = places.map(place => place[key]), p = d - 3 * c + 3 * b - a, q = 2 * (c - 2 * b + a), r = b - a, root = Math.sqrt(Math.max(0, q * q - 4 * p * r));
          return Math.abs(p) < 1e-12 ? [-r / q] : [(-q + root) / (2 * p), (-q - root) / (2 * p)];
        });
        for (const t of [...Array.from({ length: 15 }, (_, i) => (i + 1) / 16), ...bends]) {
          if (!(t > 0 && t < 1)) continue;
          const { before: [, ab], after: [bc], ...at } = pointOn(from, to, t);
          if (ab.x !== bc.x || ab.y !== bc.y) sides(at, way(ab, bc));
        }
      }
      lines.push(line);
    }
    if (!lines.length) { if (cap !== 'butt') add(points[part.from].x, points[part.from].y, half); continue; }
    lines.forEach((line, i) => { if (i) corner(line.from, lines[i - 1].end, line.start); });
    if (part.closed) corner(lines[0].from, lines.at(-1).end, lines[0].start);
    if (part.closed && !dashed) continue;
    end(lines[0].from, lines[0].start.map(value => -value));
    end(lines.at(-1).to, lines.at(-1).end);
  }
  if (left > right) return null;
  // Every dash has ends, and one beside a corner goes straight on.
  const more = dashed && cap !== 'butt' ? half * (cap === 'square' ? Math.SQRT2 : 1) : 0;
  return { x: left - more, y: top - more, w: right - left + more * 2, h: bottom - top + more * 2 };
}

// The first free place for a box in an area: its middle, then in steps to the lower right, then from the upper left of
// that line on, and then on the lines beside it. A box that is larger than the area covers it at all of these places.
// `taken` are the places that are in use, and `round` makes the middle a plain number. null when all of them are.
export function freePlace(area, { w, h }, step, taken = [], round = value => value) {
  // How many steps there are from the middle to both sides.
  const along = (start, size, own) => {
    const [from, to] = [start, start + size - own].sort((a, b) => a - b), middle = Math.min(to, Math.max(from, round((from + to) / 2)));
    return { middle, least: -Math.floor((middle - from) / step + 1e-9), most: Math.floor((to - middle) / step + 1e-9) };
  };
  const x = along(area.x, area.w, w), y = along(area.y, area.h, h);
  const free = (column, row) => {
    const place = { x: x.middle + column * step, y: y.middle + row * step };
    return taken.some(other => Math.abs(other.x - place.x) < step / 2 && Math.abs(other.y - place.y) < step / 2) ? null : place;
  };
  for (let line = 0; line <= Math.max(x.most - y.least, y.most - x.least); line++) for (const beside of line ? [line, -line] : [0]) {
    // On each of these lines, the column is so much further than the row.
    const from = Math.max(x.least, y.least + beside), to = Math.min(x.most, y.most + beside), start = line ? from : 0;
    for (let i = 0; i <= to - from; i++) {
      const column = start + i > to ? start + i - (to - from + 1) : start + i, place = free(column, column - beside);
      if (place) return place;
    }
  }
  return null;
}

const ROUND = .5522847498; // how far the handles of a quarter circle reach
// Closed paths for a circle or ellipse and for a rectangle with or without round corners. They begin where SVG begins
// these shapes, so that dashes stay in place.
export function ellipsePoints(cx, cy, rx, ry) {
  const kx = rx * ROUND, ky = ry * ROUND, right = cx + rx, left = cx - rx, top = cy - ry, bottom = cy + ry;
  return [
    { x: right, y: cy, c1: { x: cx + kx, y: top }, c2: { x: right, y: cy - ky } },
    { x: cx, y: bottom, c1: { x: right, y: cy + ky }, c2: { x: cx + kx, y: bottom } },
    { x: left, y: cy, c1: { x: cx - kx, y: bottom }, c2: { x: left, y: cy + ky } },
    { x: cx, y: top, c1: { x: left, y: cy - ky }, c2: { x: cx - kx, y: top } },
  ];
}
export function rectPoints(x, y, w, h, rx = 0, ry = 0) {
  const right = x + w, bottom = y + h;
  rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
  if (!(rx > 0 && ry > 0)) return [{ x, y }, { x: right, y }, { x: right, y: bottom }, { x, y: bottom }];
  const kx = rx * (1 - ROUND), ky = ry * (1 - ROUND);
  return [
    { x: x + rx, y, c1: { x, y: y + ky }, c2: { x: x + kx, y } },
    { x: right - rx, y },
    { x: right, y: y + ry, c1: { x: right - kx, y }, c2: { x: right, y: y + ky } },
    { x: right, y: bottom - ry },
    { x: right - rx, y: bottom, c1: { x: right, y: bottom - ky }, c2: { x: right - kx, y: bottom } },
    { x: x + rx, y: bottom },
    { x, y: bottom - ry, c1: { x: x + kx, y: bottom }, c2: { x, y: bottom - ky } },
    { x, y: y + ry },
  ].filter((point, i, all) => point.c1 || point.x !== all[(i + 7) % 8].x || point.y !== all[(i + 7) % 8].y);
}

// A box { x, y, w, h } whose corners have the radii [rx, ry] each, from the left upper one around to the left lower one.
export function roundedPoints({ x, y, w, h }, radii) {
  const corners = [[x, y, 1, 1], [x + w, y, -1, 1], [x + w, y + h, -1, -1], [x, y + h, 1, -1]];
  return corners.flatMap(([atX, atY, right, down], i) => {
    const [rx, ry] = radii[i], upright = part => ({ x: atX, y: atY + down * ry * part }), level = part => ({ x: atX + right * rx * part, y: atY });
    if (!(rx && ry)) return [{ x: atX, y: atY }];
    const [from, to] = i % 2 ? [level, upright] : [upright, level];
    return [from(1), { ...to(1), c1: from(1 - ROUND), c2: to(1 - ROUND) }];
  }).filter((point, i, all) => !i || point.c1 || point.x !== all[i - 1].x || point.y !== all[i - 1].y);
}
// Whether a path gets into what the round corners of such a box cut off. `fill` is the rule for its area, or '' without one. `reach`
// is how far its line goes to both sides, and `tips` how far the line can go at the points, where its corners are.
export function entersCorners(points, closed, { box, radii }, { fill = 'nonzero', reach = 0, tips = reach } = {}) {
  const lines = [], ends = []; // `ends` are the lines that only the area has, because it is always closed
  for (const { from, to, closed: isClosed } of partsOf(points, closed)) {
    for (let i = from + 1; i <= to; i++) {
      const [a, b] = [points[i - 1], points[i < to ? i : from]], steps = b.c1 && (i < to || isClosed) ? 24 : 1;
      if (steps === 1) { (i < to || isClosed ? lines : ends).push([a, b]); continue; }
      const places = Array.from({ length: steps + 1 }, (_, step) => pointOn(a, b, step / steps));
      for (let step = 0; step < steps; step++) lines.push([places[step], places[step + 1]]);
    }
  }
  return radii.some(([rx, ry], i) => {
    if (!(rx && ry)) return false;
    const isRight = i === 1 || i === 2, isLow = i > 1;
    // How far a place is on the way to the corner: 0 where the arc begins and 1 at the edge, on both axes.
    const u = ({ x }) => (isRight ? x - box.x - box.w + rx : box.x + rx - x) / rx, v = ({ y }) => (isLow ? y - box.y - box.h + ry : box.y + ry - y) / ry;
    const isIn = ([a, b], by) => {
      const [far, low] = [by / rx, by / ry], [x, y, x2, y2] = [u(a) + far, v(a) + low, u(b) + far, v(b) + low];
      let start = 0, end = 1;
      // The part of the line that lies before the corner. What is furthest from the middle of the arc there is one of its ends.
      for (const [at, way, most] of [[x, x2 - x, 1 + far * 2], [y, y2 - y, 1 + low * 2]]) {
        if (!way) { if (at < 0 || at > most) return false; continue; }
        const both = [-at / way, (most - at) / way];
        start = Math.max(start, Math.min(...both)); end = Math.min(end, Math.max(...both));
      }
      return start <= end && [start, end].some(t => (x + (x2 - x) * t) ** 2 + (y + (y2 - y) * t) ** 2 > 1.0012);
    };
    if (lines.some(line => isIn(line, reach)) || tips > reach && points.some(point => isIn([point, point], tips))) return true;
    if (!fill) return false;
    if (ends.some(line => isIn(line, 0))) return true;
    // No line comes near, so the whole corner is in the area or outside of it, as one place in it is.
    const at = { x: isRight ? box.x + box.w - rx * .1 : box.x + rx * .1, y: isLow ? box.y + box.h - ry * .1 : box.y + ry * .1 };
    let turns = 0, crossed = 0;
    for (const [a, b] of [...lines, ...ends]) {
      if (a.y > at.y === b.y > at.y || a.x + (at.y - a.y) / (b.y - a.y) * (b.x - a.x) <= at.x) continue;
      turns += b.y > a.y ? 1 : -1; crossed++;
    }
    return fill === 'evenodd' ? crossed % 2 > 0 : turns !== 0;
  });
}

// ---- The border of an svg element, as Chromium draws it
// The dark and the light shade of the colors [r, g, b] from 0 to 255 for borders that look carved or raised.
function borderShades(color) {
  const by = (color, change) => { const most = Math.max(...color) / 255, factor = most && Math.min(1, Math.max(0, most + change)) / most; return most || change < 0 ? color.map(part => Math.floor(part / 255 * factor * 255.9999)) : [84, 84, 84]; };
  // What is about as dark as #202020 has no darker shade that could be seen, so both are lighter.
  const [r, g, b] = color.map(part => part <= 10 ? part / 3294.6 : ((part / 255 + .055) / 1.055) ** 2.4), light = by(color, .33);
  return .2126 * r + .7152 * g + .0722 * b < .01445 ? [light, by(light, .33)] : [by(color, -.33), light];
}
// The stripes of a border line of `width` pixels, from its outer edge at 0 to its inner edge at 1, as [from, to, shade].
function borderStripes(kind, width, isRound) {
  const third = Math.round(width / 3) / width, half = Math[isRound ? 'floor' : 'ceil'](width / 2) / width;
  if (kind === 'double' && width >= 3) return [[0, third], [1 - third, 1]];
  if ((kind === 'groove' || kind === 'ridge') && width >= 2) return [[0, half, kind === 'groove' ? 'inset' : 'outset'], [half, 1, kind === 'groove' ? 'outset' : 'inset']];
  return [[0, 1, kind === 'inset' || kind === 'outset' ? kind : undefined]];
}
// The shapes for the border of a box of `w` by `h` as [name, attributes]. The lists go around it: `widths`, `kinds`, `colors`
// (as in CSS) and `channels` (the same as [r, g, b, opacity]) from the top side to the left one, `radii` ([rx, ry]) from the
// left upper corner to the left lower one. `px` is the size of a unit in pixels. Only sides in `drawn` are needed. For a side
// of dashes or dots it returns nothing, or with round corners the line around the box to put them on. Where the sides differ,
// a third value { side, clip } says which part of that line is to be seen.
export function borderShapes({ w, h, widths, kinds, colors, channels, radii, px = 1, drawn = [0, 1, 2, 3] }) {
  const next = i => (i + 1) % 4, isRound = radii.some(([rx, ry]) => rx && ry), stripes = kinds.map((kind, i) => borderStripes(kind, widths[i] * px, isRound)), shapes = [];
  const corners = [[0, 0, 1, 1], [w, 0, -1, 1], [w, h, -1, -1], [0, h, 1, -1]], isBroken = kind => kind === 'dashed' || kind === 'dotted', spot = (x, y) => `${rounded(x, 4)} ${rounded(y, 4)}`;
  const isAlike = list => list.every(item => item === list[0]), isEven = [widths, kinds, colors].every(isAlike);
  const colorOf = (i, shade) => {
    if (!shade) return colors[i];
    const [r, g, b, a = 1] = channels[i], own = borderShades([r, g, b])[(shade === 'inset') === (i === 0 || i === 3) ? 0 : 1];
    return a < 1 ? `rgba(${[...own, a].join(', ')})` : '#' + own.map(part => part.toString(16).padStart(2, '0')).join('');
  };
  // How far the edge of a stripe lies inside of the box, on each side. Sides of one kind have their edges in the same place.
  const insets = (side, stripe, end) => widths.map((width, i) => (kinds[i] === kinds[side] && stripes[i].length === stripes[side].length ? stripes[i] : stripes[side])[stripe][end] * width);
  // One edge along some sides as steps [x, y, rx, ry], where radii stand for an arc to that place. At its ends it is cut on
  // the line from the outer to the inner corner of the border.
  const edge = (sides, inset) => {
    const turns = corners.map(([x, y, right, down], i) => {
      const across = i === 0 || i === 3 ? 3 : 1, along = i < 2 ? 0 : 2, dx = inset[across], dy = inset[along], a = Math.max(0, radii[i][0] - dx), b = Math.max(0, radii[i][1] - dy);
      if (!(a && b)) { const at = [x + right * dx, y + down * dy, 0, 0]; return { at, upright: at, level: at }; }
      const on = angle => [dx + a * (1 - Math.cos(angle)), dy + b * (1 - Math.sin(angle))];
      let low = 0, high = Math.PI / 2;
      for (let step = 0; step < 40; step++) { const middle = (low + high) / 2, [ax, ay] = on(middle); if (ax * widths[along] < ay * widths[across]) low = middle; else high = middle; }
      const place = (ax, ay) => [x + right * ax, y + down * ay, a, b];
      return { at: place(...on(high)), upright: place(dx, dy + b), level: place(dx + a, dy) };
    });
    return [turns[sides[0]].at, ...sides.flatMap(side => {
      const [from, to] = [turns[side], turns[next(side)]], [start, end] = side % 2 ? [from.upright, to.upright] : [from.level, to.level];
      return [start, [end[0], end[1], 0, 0], to.at];
    })];
  };
  const line = ([x, y, a, b], sweep, [x0, y0]) => spot(x, y) === spot(x0, y0) ? '' : (a && b ? `A${spot(a, b)} 0 0 ${sweep} ` : 'L') + spot(x, y);
  const along = steps => steps.map((step, i) => i ? line(step, 1, steps[i - 1]) : 'M' + spot(...step));
  const outline = (outer, inner) => {
    const back = inner.map((step, i) => i === inner.length - 1 ? 'L' + spot(...step) : line([step[0], step[1], inner[i + 1][2], inner[i + 1][3]], 0, inner[i + 1])).reverse();
    return [...along(outer), ...back].join('') + 'Z';
  };
  // Dashes begin at the upper side, behind its left corner.
  const middleLine = () => { const [, first, ...others] = edge([0, 1, 2, 3], widths.map(width => width / 2)); return along([first, ...others, first]).join('') + 'Z'; };
  if (isEven && !stripes[0][0][2]) {
    const [width] = widths, [[rx, ry]] = radii, drawnBy = { fill: 'none', stroke: colors[0] };
    if (isBroken(kinds[0])) return isRound ? [['path', { d: middleLine(), ...drawnBy, 'stroke-width': width }]] : [];
    // An outline has the right corners only when the inner edge is still round or the outer one is not any more.
    if (isAlike(radii.map(String)) && stripes[0].every(([from, to]) => Math.min(rx, ry) >= to * width || Math.max(rx, ry) <= from * width)) {
      return stripes[0].map(([from, to]) => {
        const middle = (from + to) / 2 * width;
        return ['rect', { x: middle, y: middle, width: w - 2 * middle, height: h - 2 * middle, rx: Math.max(0, rx - middle), ry: Math.max(0, ry - middle), ...drawnBy, 'stroke-width': (to - from) * width }];
      });
    }
  }
  const sides = drawn.filter(i => widths[i] && !isBroken(kinds[i]));
  for (const stripe of [0, 1]) {
    // Sides beside each other become one shape where they look alike, so that no line shows between them.
    const runs = [], isLike = (a, b) => kinds[a] === kinds[b] && stripes[a].length === stripes[b].length && colorOf(a, stripes[a][stripe][2]) === colorOf(b, stripes[b][stripe][2]);
    for (const side of sides) if (stripes[side][stripe]) { if (runs.at(-1)?.at(-1) === side - 1 && isLike(side, side - 1)) runs.at(-1).push(side); else runs.push([side]); }
    if (runs.length > 1 && runs[0][0] === 0 && runs.at(-1).at(-1) === 3 && isLike(0, 3)) runs[0].unshift(...runs.pop());
    for (const run of runs) {
      const [side] = run, fill = colorOf(side, stripes[side][stripe][2]), isBelow = isRound && !stripe && stripes[side][1]?.[0] === stripes[side][0][1] && !(channels[side][3] < 1);
      // Between two arcs beside each other the ground would show through, so the inner one lies on the other.
      const outer = edge(run, insets(side, stripe, 0)), inner = edge(run, insets(side, isBelow ? 1 : stripe, 1));
      if (isRound) shapes.push(['path', { d: outline(outer, inner), fill, stroke: 'none' }]);
      else shapes.push(['polygon', { points: [...outer, ...inner.reverse()].map(([x, y]) => `${rounded(x, 4)},${rounded(y, 4)}`).filter((point, i, all) => point !== all[i - 1]).join(' '), fill, stroke: 'none' }]);
    }
  }
  if (isRound) for (const side of drawn) if (widths[side] && isBroken(kinds[side]) && [side, next(side)].some(corner => radii[corner][0])) {
    shapes.push(['path', { d: middleLine(), fill: 'none', stroke: colors[side], 'stroke-width': widths[side] }, { side, clip: outline(edge([side], [0, 0, 0, 0]), edge([side], widths)) }]);
  }
  return shapes;
}
