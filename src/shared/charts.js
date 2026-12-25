// Bar, line and pie charts on a canvas, with numbers on the axis and names for the slices. axisSteps() and pieSlices()
// need no page, and drawChart() needs only the 2D context of a canvas.
import { strokeLine } from './chart-line.js';
import { extent } from './numbers.js';

const BACKGROUND = '#10130f', INK = '#cfd6c8', GRID = '#2b3029', ZERO = '#7d857a';
// Neighbours differ for colour-blind readers too. The grey is for the slice that holds the small rest.
const SLICES = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#c8e83c', '#a05a2c', '#88e8fc', '#f4d0f0'], REST = '#7d857a';

const grouped = new Intl.NumberFormat('en', { maximumFractionDigits: 6 }), short = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 3 });
/**
 * The numbers on an axis for values from `low` to `high`, as [{ value, label }]. They go up by 1, 2 or 5, or by ten,
 * a hundred, a tenth ... of that, and the first and last enclose the values.
 */
export function axisSteps(low, high, most = 6) {
  if (!(high / most - low / most > 1e-300)) [low, high] = Math.abs(low) < 1e-290 ? [0, 1] : low > 0 ? [0, high] : [low, 0];
  const rough = high / most - low / most;
  let power = Math.floor(Math.log10(rough)), factor = [1, 2, 5].find(factor => Number(`${factor}e${power}`) >= rough * (1 - 1e-9));
  if (!factor) { factor = 1; power++; }
  const step = Number(`${factor}e${power}`), first = Math.floor(low / step + 1e-9), last = Math.ceil(high / step - 1e-9);
  const values = Array.from({ length: last - first + 1 }, (_, i) => Math.max(-Number.MAX_VALUE, Math.min(Number.MAX_VALUE, Number(`${(first + i) * factor}e${power}`))));
  const largest = Math.max(Math.abs(values[0]), Math.abs(values.at(-1)));
  const write = largest >= 1e15 || power < -6 ? value => value ? value.toExponential(14).replace(/\.?0+e/, 'e') : '0' : power < 0 ? value => value.toFixed(-power) : value => grouped.format(value);
  const labels = values.map(write), shorter = values.map(value => short.format(value));
  const useShort = largest >= 1e4 && largest < 1e15 && power >= 0 && new Set(shorter).size === values.length;
  return values.map((value, i) => ({ value, label: (useShort ? shorter : labels)[i] }));
}
// Zero is part of the axis, except for a line whose values are far from zero and close together. It would look flat.
function axisFor(values, type) {
  const [low, high] = extent(values.filter(value => value !== null));
  const near = type === 'line' && low !== high && low * high > 0 && high - low < Math.max(Math.abs(low), Math.abs(high)) / 6;
  return near ? axisSteps(low, high) : axisSteps(Math.min(0, low), Math.max(0, high));
}
/** The slices of a pie as [{ label, value, share, color }]. Of more than `most`, the smallest become one slice. */
export function pieSlices(labels, values, most = SLICES.length + 1) {
  const all = values.flatMap((value, i) => value === null ? [] : [{ label: labels[i], value, i }]);
  const [, largest] = extent(all.map(({ value }) => value)), scaled = all.map(slice => slice.value / largest), total = scaled.reduce((sum, value) => sum + value, 0);
  const shared = all.map((slice, at) => ({ ...slice, share: scaled[at] / total }));
  const large = shared.length > most ? new Set([...shared].sort((a, b) => b.value - a.value).slice(0, most - 1)) : new Set(shared);
  const slices = shared.filter(slice => large.has(slice)).map(({ label, value, share }, i) => ({ label, value, share, color: SLICES[i] ?? REST }));
  const rest = shared.filter(slice => !large.has(slice)), sum = key => rest.reduce((sum, slice) => sum + slice[key], 0);
  if (rest.length) slices.push({ label: `Other (${rest.length} values)`, value: sum('value'), share: sum('share'), color: REST, others: rest.length });
  return slices;
}
const percent = share => share > 0 && share < .001 ? '<0.1%' : (share * 100).toFixed(1) + '%';

/**
 * Draws a chart over the whole canvas. `values` are numbers, or null where a row has none: a line has a gap there.
 * `write` turns a number into text, and `size` is the height of the letters. For a pie no value may be below zero, and one must be above it. Returns its slices.
 */
export function drawChart(ctx, { type, labels, values, title = '', color, write = String, size = 11 }) {
  const { width, height } = ctx.canvas, plain = `${size}px sans-serif`, top = title ? 18 + 2 * size : 18;
  const names = labels.map(label => String(label).replace(/\s+/g, ' ').trim());
  // Cuts a text that has no room.
  const cut = (text, room) => {
    if (ctx.measureText(text).width <= room) return text;
    let low = 0, high = Math.min(text.length, 300);
    while (low < high) { const middle = (low + high + 1) >> 1; if (ctx.measureText(text.slice(0, middle).trimEnd() + '…').width <= room) low = middle; else high = middle - 1; }
    return low ? text.slice(0, low).replace(/[\ud800-\udbff]$/, '').trimEnd() + '…' : '';
  };
  const words = (text, x, y, align) => { ctx.textAlign = align; ctx.fillText(text, x, y); };
  const across = (y, from, to, style) => { ctx.fillStyle = style; ctx.fillRect(from, Math.round(y), to - from, 1); };
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = INK;
  ctx.font = `bold ${size + 4}px sans-serif`;
  if (title) words(cut(title, width - 40), width / 2, size + 9, 'center');
  ctx.font = plain;

  if (type === 'pie') {
    const slices = pieSlices(names, values), radius = (height - top - 18) / 2, x = radius + 40, y = top + radius, line = Math.min(size + 13, (height - top - 18) / slices.length);
    const left = x + radius + 40, right = width - 24, amounts = slices.map(({ value }) => write(value)), shares = slices.map(({ share }) => percent(share));
    const widest = texts => Math.max(...texts.map(text => ctx.measureText(text).width)), shareRoom = widest(shares) + 14, amountRoom = Math.min(widest(amounts), 12 * size) + 14;
    let angle = -Math.PI / 2, legend = y - line * (slices.length - 1) / 2;
    slices.forEach(({ label, share, color }, i) => {
      const end = angle + share * Math.PI * 2, middle = (angle + end) / 2;
      ctx.fillStyle = color;
      if (share > 0) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.arc(x, y, radius, angle, end);
        ctx.closePath();
        ctx.fill();
        // A thin gap between the slices, but not where it would hide a small one.
        if (share > .01 && share < 1) { ctx.strokeStyle = BACKGROUND; ctx.lineWidth = 2; ctx.stroke(); }
      }
      ctx.fillRect(left, legend - 6, 12, 12);
      if (share >= size * .0055) { ctx.fillStyle = BACKGROUND; ctx.font = 'bold ' + plain; words(percent(share), x + Math.cos(middle) * radius * .72, y + Math.sin(middle) * radius * .72, 'center'); ctx.font = plain; }
      ctx.fillStyle = INK;
      words(cut(label || '(empty)', right - shareRoom - amountRoom - left - 20), left + 20, legend, 'left');
      words(cut(amounts[i], 12 * size), right - shareRoom, legend, 'right');
      words(shares[i], right, legend, 'right');
      angle = end;
      legend += line;
    });
    return slices;
  }

  const steps = axisFor(values, type), left = Math.ceil(Math.max(...steps.map(({ label }) => ctx.measureText(label).width))) + 22, right = width - 16, bottom = height - 2 * size - 12;
  const [low, high] = [steps[0].value, steps.at(-1).value], base = Math.min(Math.max(0, low), high), slot = (right - left) / values.length;
  // Halves, because the difference of the largest numbers is too large for a number.
  const placeOf = value => bottom - (value / 2 - low / 2) / (high / 2 - low / 2) * (bottom - top), middleOf = i => left + (i + .5) * slot;
  for (const { value, label } of steps) {
    across(placeOf(value), left, right, GRID);
    ctx.fillStyle = INK;
    words(label, left - 8, placeOf(value), 'right');
  }
  ctx.fillStyle = color;
  if (type === 'line') {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    strokeLine(ctx, values.length, i => values[i] === null ? null : [middleOf(i), placeOf(values[i])]);
    const dots = new Set(); // one for each pixel
    values.forEach((value, i) => {
      const alone = (values[i - 1] ?? null) === null && (values[i + 1] ?? null) === null;
      if (value === null || slot < 8 && !alone) return;
      const pixel = Math.round(middleOf(i)) + ' ' + Math.round(placeOf(value));
      if (dots.has(pixel)) return;
      dots.add(pixel);
      ctx.beginPath();
      ctx.arc(middleOf(i), placeOf(value), 3.5, 0, Math.PI * 2);
      ctx.fill();
    });
  } else {
    const bar = Math.max(1, Math.min(56, slot * .7)), zero = placeOf(base);
    values.forEach((value, i) => { if (value) ctx.fillRect(middleOf(i) - bar / 2, Math.min(zero, placeOf(value)), bar, Math.abs(placeOf(value) - zero)); });
  }
  if (low <= 0 && high >= 0) across(placeOf(0), left, right, ZERO);
  ctx.fillStyle = INK;
  // Every name if about six letters of each have room. Otherwise some are left out, and the others get more room.
  const [, longest] = extent(names.slice(0, 2000).map(name => ctx.measureText(name.slice(0, 40)).width)), stepFor = room => Math.max(1, Math.ceil((Math.min(longest, room) + 8) / slot));
  const every = stepFor(4 * size) > 1 ? stepFor(12 * size) : 1;
  names.forEach((name, i) => {
    if (i % every) return;
    const x = middleOf(i);
    words(cut(name, Math.min(every * slot - 8, 2 * x - 8, 2 * (width - x) - 8)), x, bottom + size + 6, 'center');
  });
}
