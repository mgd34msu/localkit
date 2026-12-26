// The chart of a result, { mode, points: [[name, value]], label }, in the colours of the page.
import { imageBlob, keptContext } from './canvas.js';
import { LISTABLE, columnMarks, drawKey, headingLines, layoutNames, lookAlikes, wrapText, writeText } from './chart-names.js';
import { extent } from './numbers.js';

// Draws over the whole canvas, on `background` if there is one. The canvas grows downwards when the label or the names need
// more lines, or when names are listed with their full text. canvas.chartMarks then says which name stands where.
export function drawResultChart(canvas, { mode, points, label }, background) {
  const ctx = keptContext(canvas);
  const width = canvas.width, height = canvas.baseHeight ??= canvas.height;
  const color = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  const foreground = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim();
  const values = points.map(([, value]) => value);
  if (!values.length) return;
  let [min, max] = extent([0, ...values]);
  if (min === max) max = 1;
  const font = '14px sans-serif';
  ctx.font = font;
  const heading = label ? headingLines(ctx, label, width - 44) : { lines: [], cut: false };
  const headRoom = Math.max(0, heading.lines.length - 1) * 18, headingKey = heading.cut ? [['', label]] : [];
  // Sets the height of the picture, which empties it, and draws the background, the label and the listed names.
  const begin = (end, key) => {
    ctx.font = font;
    const listed = drawKey(ctx, key, { top: end, ink: foreground, draw: false });
    canvas.height = Math.ceil(end + listed);
    if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, width, canvas.height); }
    ctx.font = font;
    drawKey(ctx, key, { top: end, ink: foreground });
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = foreground;
    heading.lines.forEach((line, i) => writeText(ctx, line, 22, 24 + i * 18, label));
  };
  const marks = found => { canvas.chartMarks = { ...found, heading: label ? { name: label, bottom: 32 + headRoom } : null }; };
  if (mode === 'Pie') {
    const total = values.reduce((sum, value) => sum + Math.max(value, 0), 0), y = 177 + headRoom;
    const alike = lookAlikes(points.slice(0, 12).map(([name]) => name)), key = [...headingKey], entries = [];
    // The legend names the first 12 rows, each in as many lines as it needs. The others are listed below, if there are not too many.
    let at = 55 + headRoom;
    points.slice(0, 12).forEach(([name, value], i) => {
      if (!total || value <= 0) { at += 21; return; }
      const hue = `hsl(${i * 137.5}, 63%, 59%)`;
      let lines = wrapText(ctx, (alike(i) ? `#${i + 1} ` : '') + name, width - 424, { split: true });
      if (lines.length > 6) {
        lines = headingLines(ctx, `#${i + 1} ${name}`, width - 424).lines;
        key.push([`#${i + 1}`, name, hue]);
      }
      const entry = { i, name, lines, hue, top: at, height: Math.max(21, lines.length * 17 + 4) };
      entries.push(entry);
      at += entry.height;
    });
    if (total && points.length <= LISTABLE) points.forEach(([name, value], i) => { if (i >= 12 && value > 0) key.push([`#${i + 1}`, String(name), `hsl(${i * 137.5}, 63%, 59%)`]); });
    begin(Math.max(height + headRoom, at + 6), key);
    const turns = [];
    let start = -Math.PI / 2;
    points.forEach(([, value], i) => {
      if (!total || value <= 0) return;
      const end = start + 2 * Math.PI * value / total;
      turns.push({ i, from: start + Math.PI / 2, to: end + Math.PI / 2 });
      ctx.fillStyle = `hsl(${i * 137.5}, 63%, 59%)`;
      ctx.beginPath(); ctx.moveTo(215, y); ctx.arc(215, y, 130, start, end); ctx.fill();
      start = end;
    });
    for (const { name, lines, hue, top } of entries) {
      ctx.fillStyle = hue;
      ctx.fillRect(390, top, 12, 12);
      ctx.fillStyle = foreground;
      lines.forEach((line, k) => writeText(ctx, line, 414, top + 10 + k * 17, String(name)));
    }
    marks({
      count: points.length,
      get(i) {
        const entry = entries.find(entry => entry.i === i), [name, value] = points[i];
        return { name: String(name), value: String(value), x: entry ? 400 : 215, y: entry ? entry.top : y };
      },
      find(px, py) {
        if (px >= 390) return entries.find(({ top, height }) => py >= top - 3 && py < top - 3 + height)?.i ?? -1;
        if (Math.hypot(px - 215, py - y) > 130) return -1;
        const turn = (Math.atan2(py - y, px - 215) + Math.PI * 2.5) % (Math.PI * 2);
        return turns.find(({ from, to }) => turn >= from && turn < to)?.i ?? -1;
      },
    });
    return;
  }
  // The largest and the smallest value and the zero line are named on the left, where they do not overlap.
  const largest = Math.max(max, -min), format = new Intl.NumberFormat('en', { notation: largest < 0.0001 || largest >= 1e15 ? 'scientific' : 'compact', maximumSignificantDigits: 3 });
  const named = [...new Set([max, 0, min])].map(value => [value, value ? format.format(value) : '0']);
  const left = Math.max(60, ...named.map(([, text]) => Math.ceil(ctx.measureText(text).width) + 14));
  const step = (width - left - 35) / values.length;
  const y = value => height + headRoom - 54 - (value - min) / (max - min) * (height - 102);
  const names = layoutNames(ctx, points.map(([name]) => name), { left, step, y: height + headRoom - 23 });
  const under = height + headRoom + names.height;
  begin(under, [...headingKey, ...names.key]);
  ctx.strokeStyle = foreground;
  ctx.globalAlpha = 0.35;
  ctx.beginPath(); ctx.moveTo(left, y(0)); ctx.lineTo(width - 20, y(0)); ctx.stroke(); ctx.globalAlpha = 1;
  ctx.fillStyle = foreground;
  ctx.textAlign = 'right';
  for (const [value, text] of named) if (value === 0 || Math.abs(y(value) - y(0)) > 14) ctx.fillText(text, left - 6, y(value) + 5);
  ctx.textAlign = 'left';
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  values.forEach((value, i) => {
    const x = left + (i + 0.5) * step;
    if (mode === 'Line') { if (i) ctx.lineTo(x, y(value)); else ctx.moveTo(x, y(value)); }
    else if (mode === 'Scatter') { ctx.moveTo(x + 3, y(value)); ctx.arc(x, y(value), 3, 0, 2 * Math.PI); }
    else ctx.fillRect(x - step * .33, Math.min(y(value), y(0)), Math.max(1, step * .66), Math.abs(y(0) - y(value)));
  });
  if (mode === 'Line') ctx.stroke();
  if (mode === 'Scatter') ctx.fill();
  ctx.fillStyle = foreground;
  names.draw();
  marks(columnMarks({ labels: points.map(([name]) => name), values, left, slot: step, top: 40 + headRoom, end: under, write: String, place: i => [left + (i + 0.5) * step, y(values[i])] }));
}
/** The chart as a PNG on the background of its panel. */
export function chartPicture(chart) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 720, height: 340 });
  drawResultChart(canvas, chart, getComputedStyle(document.documentElement).getPropertyValue('--panel').trim());
  return imageBlob(canvas);
}
