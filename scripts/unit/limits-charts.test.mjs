// Names in charts: two different names never look the same, and no number is cut so that it reads as another one.
import test from 'node:test';
import assert from 'node:assert/strict';
import './asset-urls.mjs';
import * as chartNames from '../../src/shared/chart-names.js';
import { drawChart } from '../../src/shared/charts.js';
import { drawFrame, frameSize } from '../../src/shared/frames.js';
import { drawResultChart } from '../../src/shared/result-chart.js';

const { fittingText, writeNames } = chartNames;

// Stands in for the 2D context of a canvas: every sign is 7 pixels wide, and what is written is noted with its place.
function paper(width = 720, height = 340) {
  const written = [], nothing = () => {};
  const context = { canvas: { width, height }, written, measureText: text => ({ width: text.length * 7 }), fillText(text, x, y) { written.push({ text, x: Math.round(x), y: Math.round(y), direction: this.direction }); } };
  return new Proxy(context, { get: (own, key) => key in own ? own[key] : nothing });
}
// The labels under a chart: the lines that stand at the same place, joined.
function labelsUnder(written, from) {
  const at = new Map();
  for (const { text, x, y } of written) if (y >= from) at.set(x, [...at.get(x) ?? [], text]);
  return [...at.values()].map(lines => lines.join(' '));
}
const under = names => {
  const ctx = paper();
  writeNames(ctx, names, { left: 60, step: 625 / names.length, y: 300 });
  return labelsUnder(ctx.written, 300);
};
const parts = count => Array.from({ length: count }, (_, i) => `Quarterly revenue report for the northern region, part ${i + 1}`);
// Whether all of each name can be read in the written texts, whose lines follow each other.
const allWritten = (written, names) => { const all = written.map(({ text }) => text).join(' '); for (const name of names) assert.ok(all.includes(name), `${name} is not written whole: ${all}`); };
const onPage = draw => {
  const { document, getComputedStyle } = globalThis;
  Object.assign(globalThis, { document: {}, getComputedStyle: () => ({ getPropertyValue: () => '#000' }) });
  try { return draw(); } finally { Object.assign(globalThis, { document, getComputedStyle }); }
};

test('long names that begin alike are different under a chart', () => {
  for (const count of [2, 4, 7, 12, 30]) {
    const shown = under(parts(count));
    assert.ok(shown.length > 1 && new Set(shown).size === shown.length, `${count}: ${shown}`);
  }
  // The same for names that differ only in the middle or at the start, and for names without spaces.
  for (const form of [i => `Sales in the branch ${['north', 'south', 'east', 'west', 'central'][i]} of the company, all products together`, i => `${['Planned', 'Actual', 'Former', 'Target', 'Minimum'][i]} revenue of the whole company in all regions`, i => `the-same-long-file-name-without-any-spaces-${i}-and-the-same-end.csv`]) {
    const shown = under(Array.from({ length: 5 }, (_, i) => form(i)));
    assert.ok(shown.length > 2 && new Set(shown).size === shown.length, shown.join(' / '));
  }
});

test('names are cut where they are alike, and never through a number', () => {
  const ctx = paper(), shorten = (names, room) => chartNames.shortNames(ctx, names, names.map(() => room));
  assert.deepEqual(shorten(['configuration_value_alpha', 'configuration_value_beta'], 140), ['configuration_…alpha', 'configuration_v…beta']);
  const middle = shorten(['Report of the region North for the year', 'Report of the region South for the year'], 150);
  assert.ok(middle[0].includes('North') && middle[1].includes('South'), middle.join(' / '));
  // A number that has no room cannot be told: no label rather than a part of it.
  assert.deepEqual(shorten(['price_2026000000000000000', 'price_2027000000000000000'], 120), [null, null]);
  assert.deepEqual(shorten(['1 250 000 inhabitants', '2 250 000 inhabitants'], 60), [null, null]);
  // Names that only differ in what a screen does not show are not two labels that look the same.
  assert.deepEqual(shorten(['North', 'North\u200b'], 100), [null, null]);
  for (const [text, room] of [['1 250 000 inhabitants', 40], ['Change -12500 points', 90], ['Price €1,250.50 net', 80], ['Weight 12kg of flour', 70], ['Version 1.2.10', 80], ['Offset 1.5e+20 m', 80], ['Host 192.168.100.200', 85]]) {
    const cut = fittingText(ctx, text, room), start = cut.replace(/…$/, '');
    assert.doesNotMatch(`${start}|${text.slice(start.length)}`, /[-−.,:€]\|\d|\d[ .,:]?\|[ .,:]?\d|\d\|(?:kg|e)|[-€]\|\d/u, `${text}: ${cut}`);
  }
});

test('what a chart does not write whole is listed under it, and a number has a number sign when nothing else works', () => {
  const ids = ['1234567890123456789012345678901234567890', '1234567890123456789012345678901234567891', '1234567890123456789012345678901234567892'];
  const ctx = paper(400), plan = chartNames.layoutNames(ctx, ids, { left: 60, step: 100, y: 300 });
  assert.deepEqual(plan.labels.map(({ lines }) => lines.join()), ['#1', '#2', '#3']);
  assert.deepEqual(plan.key, ids.map((name, i) => [`#${i + 1}`, name]));
});

test('the pie legends and bars of Data Studio tell long names apart and write them whole', () => {
  for (const type of ['pie', 'bar', 'line']) {
    const ctx = paper(760), names = parts(4);
    drawChart(ctx, { type, labels: names, values: [1, 2, 3, 4], color: '#fff' });
    allWritten(ctx.written, names);
  }
});

test('the chart of a result tells long names apart, in bars and in the legend of a pie', () => {
  for (const mode of ['Bar', 'Pie']) {
    const ctx = paper(), names = parts(4), canvas = { width: 720, height: 340, getContext: () => ctx };
    onPage(() => drawResultChart(canvas, { mode, points: names.map((name, i) => [name, i + 1]), label: 'Sales' }));
    allWritten(ctx.written, names);
    // Lines that the names need make the picture higher.
    assert.ok(mode !== 'Bar' || canvas.height > 340, String(canvas.height));
    assert.equal(canvas.chartMarks?.count, 4);
    assert.equal(canvas.chartMarks.get(3).name, names[3]);
  }
});

test('a title with a long number at its start is written whole, also with little room', () => {
  const title = '1 250 000 000 inhabitants of the northern coast and the islands around it, as counted by the offices of all the towns there';
  for (const width of [760, 400]) {
    const ctx = paper(width);
    drawChart(ctx, { type: 'bar', labels: ['a', 'b'], values: [1, 2], color: '#fff', title });
    allWritten(ctx.written, [title]);
    assert.ok(ctx.written.every(({ text }) => !/^1( 250)?( 000)?…$/.test(text)), ctx.written.map(({ text }) => text).join(' / '));
  }
  const ctx = paper();
  onPage(() => drawResultChart({ width: 720, height: 340, getContext: () => ctx }, { mode: 'Bar', points: [['a', 1]], label: title }));
  allWritten(ctx.written, [title]);
});

test('amounts in a pie legend are never cut', () => {
  const ctx = paper(760), values = [123456789012345, 1];
  drawChart(ctx, { type: 'pie', labels: ['a', 'b'], values, color: '#fff', write: value => `${value} euros and no cent` });
  allWritten(ctx.written, ['123456789012345 euros and no cent', '1 euros and no cent']);
});

test('names from the right are written from the right', () => {
  const names = ['דוח רבעוני לאזור הצפוני של החברה חלק ראשון', 'דוח רבעוני לאזור הצפוני של החברה חלק שני'];
  const ctx = paper();
  writeNames(ctx, names, { left: 60, step: 312, y: 300 });
  assert.ok(ctx.written.every(({ direction }) => direction === 'rtl'), JSON.stringify(ctx.written));
  allWritten(ctx.written, names);
});

test('the title of a window frame does not cut a number in two', () => {
  const ctx = paper(), size = frameSize('macOS', 400, 200);
  drawFrame(ctx, size, {}, { title: 'Results of the year with a total of 1 250 000 000 euros' });
  assert.match(ctx.written[0].text, /^Results of the year with a total( of)?…$/);
});

test('names that a crowded chart or the legend of a pie has no room for are listed under it', () => {
  const towns = Array.from({ length: 30 }, (_, i) => `Town hall of district ${i + 1}`);
  for (const type of ['bar', 'line']) {
    const ctx = paper(760);
    drawChart(ctx, { type, labels: towns, values: towns.map((_, i) => i + 1), color: '#fff' });
    allWritten(ctx.written, towns);
  }
  const ctx = paper();
  onPage(() => drawResultChart({ width: 720, height: 340, getContext: () => ctx }, { mode: 'Pie', points: towns.map((name, i) => [name, i + 1]), label: 'Visits' }));
  allWritten(ctx.written, towns);
  // Days follow from their neighbours.
  const days = Array.from({ length: 31 }, (_, i) => `2026-01-${String(i + 1).padStart(2, '0')}`);
  assert.deepEqual(chartNames.layoutNames(paper(), days, { left: 60, step: 625 / 31, y: 300 }).key, []);
});
