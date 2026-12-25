// The chart of a result, { mode, points: [[name, value]], label }, in the colours of the page.
import { imageBlob } from './canvas.js';
import { extent } from './numbers.js';

export function drawResultChart(canvas, { mode, points, label }) {
  const ctx = canvas.getContext('2d');
  const width = canvas.width, height = canvas.height;
  const color = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  const foreground = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim();
  const values = points.map(([, value]) => value);
  if (!values.length) return;
  let [min, max] = extent([0, ...values]);
  if (min === max) max = 1;
  ctx.font = '14px sans-serif';
  ctx.fillStyle = foreground;
  ctx.fillText(label || '', 22, 24);
  if (mode === 'Pie') {
    const total = values.reduce((sum, value) => sum + Math.max(value, 0), 0);
    let start = -Math.PI / 2;
    points.forEach(([name, value], i) => {
      if (!total || value <= 0) return;
      const end = start + 2 * Math.PI * value / total;
      ctx.fillStyle = `hsl(${i * 137.5}, 63%, 59%)`;
      ctx.beginPath(); ctx.moveTo(215, 177); ctx.arc(215, 177, 130, start, end); ctx.fill();
      if (i < 12) { ctx.fillRect(390, 55 + i * 21, 12, 12); ctx.fillStyle = foreground; ctx.fillText(String(name).slice(0, 35), 414, 65 + i * 21); }
      start = end;
    });
    return;
  }
  // The largest and the smallest value and the zero line are named on the left, where they do not overlap.
  const largest = Math.max(max, -min), format = new Intl.NumberFormat('en', { notation: largest < 0.0001 || largest >= 1e15 ? 'scientific' : 'compact', maximumSignificantDigits: 3 });
  const named = [...new Set([max, 0, min])].map(value => [value, value ? format.format(value) : '0']);
  const left = Math.max(60, ...named.map(([, text]) => Math.ceil(ctx.measureText(text).width) + 14));
  const step = (width - left - 35) / values.length;
  const y = value => height - 54 - (value - min) / (max - min) * (height - 102);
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
  ctx.textAlign = 'center';
  points.forEach(([name], i) => { if (i % Math.ceil(points.length / 9) === 0) ctx.fillText(String(name).slice(0, 9), left + (i + 0.5) * step, height - 23); });
}
/** The chart as a PNG on the background of its panel. */
export function chartPicture(chart) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 720, height: 340 }), ctx = canvas.getContext('2d');
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--panel').trim();
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  drawResultChart(canvas, chart);
  return imageBlob(canvas);
}
