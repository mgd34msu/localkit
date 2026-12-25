// Lines on a canvas. The time that a browser needs for one path with round corners grows with the square of its points when
// they jump up and down. So of the points above the same pixel only the first, the lowest, the highest and the last one are
// used, which gives the same picture, and a long line is drawn in pieces. No page access.
const PIECE = 200;

/** The points that a line through `count` points needs. `at(i)` gives [x, y] from left to right, or null for a gap. */
export function linePoints(count, at) {
  const points = [];
  let column = null;
  const finish = () => {
    if (!column) return;
    const { first, low, high, end } = column;
    points.push(...[...new Set([first, low, high, end])].sort((a, b) => a.i - b.i).map(({ point }) => point));
    column = null;
  };
  for (let i = 0; i < count; i++) {
    const point = at(i);
    if (!point) { finish(); points.push(null); continue; }
    const place = { i, point }, x = Math.floor(point[0]);
    if (column?.x !== x) { finish(); column = { x, first: place, low: place, high: place, end: place }; continue; }
    if (point[1] < column.low.point[1]) column.low = place;
    if (point[1] > column.high.point[1]) column.high = place;
    column.end = place;
  }
  finish();
  return points;
}
/** Draws a line through these points with the style of `ctx`. */
export function strokeLine(ctx, count, at) {
  let before = null, last = null, drawn = 0;
  ctx.beginPath();
  for (const point of linePoints(count, at)) {
    if (!point) { before = last = null; continue; }
    if (drawn >= PIECE) {
      ctx.stroke();
      ctx.beginPath();
      drawn = 0;
      // The last part of the line is drawn again, so that the corner behind it has its usual form.
      if (last) { if (before) { ctx.moveTo(...before); ctx.lineTo(...last); } else ctx.moveTo(...last); }
    }
    if (last) ctx.lineTo(...point); else ctx.moveTo(...point);
    [before, last] = [last, point];
    drawn++;
  }
  ctx.stroke();
}
