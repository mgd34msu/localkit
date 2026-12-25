import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeHeadline } from '../../src/shared/headline.js';
import { processorTime } from './processor-time.mjs';
import { limitsUsed, linePieces, smsInfo, xLength } from '../../src/shared/social-text.js';
import { tools } from '../../src/tools/social.js';

// Letters of one width, Japanese ones twice as wide.
const measure = (text, size) => [...text].reduce((sum, char) => sum + (char.codePointAt(0) > 0x2e80 ? 1 : 0.5), 0) * size;
const SIZES = [[1080, 1080], [1080, 1920], [1600, 900], [1500, 500], [1200, 627], [1584, 396], [1280, 720], [2560, 1440], [1200, 630], [512, 512]];
const TEXTS = {
  short: 'Big launch day', long: 'We are opening our new store in Berlin next Friday, come and say hello to the whole team',
  japanese: '新しいお店が金曜日にベルリンで開店します。スタッフ一同、皆さまのご来店を心よりお待ちしております！',
  word: 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft', link: 'https://example.org/' + 'abc'.repeat(80), page: 'many words on a small picture '.repeat(60),
};
const place = (text, [width, height], { x = 0.5, y = 0.82, size = 0.07, align } = {}) => placeHeadline({ text, x: x * width, y: y * height, size: size * height, align, width, height }, measure);
const joined = (at) => at.lines.map((line) => line.text).join('').replace(/\s/g, '');

test('LK-404 LK-405 every headline stays inside the safe area at every size', () => {
  for (const [name, text] of Object.entries(TEXTS)) for (const size of SIZES) for (const [align, x] of [['left', 0.05], ['left', 0.5], ['center', 0.5], ['center', 0.03], ['right', 0.95], ['right', 0.5]]) for (const letters of [0.07, 0.18]) {
    const at = place(text, size, { x, align, size: letters }), [width, height] = size, about = `${name} ${size} ${align} ${x} ${letters}`;
    assert.ok(at.left >= width * 0.05 - 1 && at.left + at.width <= width * 0.95 + 1, about + ' sideways');
    assert.ok(at.top >= height * 0.05 - 1 && at.top + at.height <= height * 0.95 + 1, about + ' upright');
    for (const line of at.lines) assert.ok(measure(line.text, at.size) <= width * 0.9 + 0.01, about + ' line');
    assert.equal(joined(at), text.replace(/\s/g, ''), about + ' keeps its text');
  }
});
test('LK-405 lines end between words, and only a word that is too long makes the text smaller or is cut', () => {
  const at = place(TEXTS.long, [1080, 1080]);
  assert.ok(at.lines.length > 2 && Math.abs(at.size - 75.6) < 0.01);
  for (const line of at.lines) for (const word of line.text.split(' ')) assert.ok(TEXTS.long.split(' ').includes(word), word);
  const widths = at.lines.map((line) => measure(line.text, at.size));
  assert.ok(Math.min(...widths) > Math.max(...widths) / 2, 'no single word is left over');
  const word = 'Donaudampfschifffahrtsgesellschaft';
  const one = place(word, [1080, 1080]);
  assert.deepEqual([one.lines.length, one.size < 75.6, one.size > 37.8], [1, true, true]);
  const hyphens = place('state-of-the-art-made-in-germany-since-1984', [1080, 1080]);
  assert.deepEqual([hyphens.size.toFixed(1), hyphens.lines.every((line, i, all) => i === all.length - 1 || line.text.endsWith('-'))], ['75.6', true]);
  assert.ok(place(TEXTS.japanese, [1080, 1080]).lines.every((line) => !/^[。、！]/.test(line.text)), 'no line begins with a full stop');
  assert.ok(place('100 % Rabatt '.replace(' %', '\u00a0%').repeat(9), [1080, 1080]).lines.every((line) => !/^%|100$/.test(line.text)), 'fixed spaces hold');
  assert.deepEqual(linePieces('見て #新商品 https://例え.jp/x'), ['見', 'て', ' ', '#新商品', ' ', 'https://例え.jp/x']);
  for (const text of ['', '   ', '\u00a0']) assert.equal(place(text, [1080, 1080]), null);
});
test('LK-405 a short headline is where version 1.1.0 drew it', () => {
  for (const [y, size] of [[0.82, 0.07], [0.97, 0.03], [0.04, 0.02], [0.5, 0.18]]) {
    const at = place('Hi', [1080, 1080], { y, size });
    assert.deepEqual([at.x.toFixed(3), at.lines[0].y.toFixed(3), at.size], ['540.000', (y * 1080).toFixed(3), size * 1080]);
  }
  // Dragged to the edge as a way around LK-404.
  assert.equal(place('Hi', [1080, 1080], { x: 0.03, align: 'left' }).left.toFixed(3), '32.400');
  assert.equal(place('Hi', [1080, 1080], { x: 0.97, align: 'right' }).x.toFixed(3), '1047.600');
});
test('LK-405 a pasted page of text does not freeze the preview', () => {
  const before = processorTime();
  place('word and '.repeat(1500), [1080, 1080]);
  place('x'.repeat(2000), [1080, 1080]);
  assert.ok(processorTime() - before < 5000);
});
test('LK-407 Social Character Counter and Social Studio use the same limits', async () => {
  for (const text of ['hello', '新しい😀 https://example.org/' + 'a'.repeat(300), '#one #two #three', '']) {
    const { table } = await tools['social-character-counter'].run({ input: text }), sms = smsInfo(text);
    assert.deepEqual(table.rows.slice(0, -1), limitsUsed(text).map(([name, used, limit]) => [name, limit, limit - used]));
    assert.deepEqual(table.rows.at(-1).slice(1), [sms.limit, sms.limit - sms.units]);
    assert.equal(limitsUsed(text)[0][1], xLength(text));
  }
  assert.deepEqual(Object.fromEntries(limitsUsed('').map(([name, , limit]) => [name, limit])), { 'X post': 280, 'Instagram caption': 2200, 'LinkedIn post': 3000, 'TikTok caption': 2200, 'YouTube title': 100, 'YouTube description': 5000, 'SEO description': 160 });
});
test('LK-653 Content Calendar keeps "|" in ideas and names every line it leaves out', async () => {
  const run = (input) => tools['content-calendar'].run({ input });
  const { table, skipped, stats, files } = await run('2026-01-06 | X | A | B\n\n2026/1/7 | X | slash\n2026-02-31 | X | no such day\n2026-99-99 | X | no month\n2028-02-29 | X | leap day\n01/07/2026 | X | other order\n2026-03-01 | X\n2026-03-02 | X |');
  assert.deepEqual(table.rows, [['2026-01-06', 'X', 'A | B'], ['2026-01-07', 'X', 'slash'], ['2026-03-02', 'X', ''], ['2028-02-29', 'X', 'leap day']]);
  assert.equal(stats.Posts, 4);
  assert.deepEqual(skipped.map(({ input }) => input.split(':')[0]), ['Line 4', 'Line 5', 'Line 7', 'Line 8']);
  assert.match(skipped[0].reason, /2026-02-31 is not a date/);
  const ics = await files[0].blob.text();
  assert.deepEqual([...ics.matchAll(/DTSTART;VALUE=DATE:(\d+)/g)].map((match) => match[1]), ['20260106', '20260107', '20260302', '20280229']);
  assert.match(ics, /SUMMARY:X: A \| B/);
  await assert.rejects(run('nothing here'), /YYYY-MM-DD \| Platform \| Idea.*Line 1/);
  await assert.rejects(run(''), /YYYY-MM-DD \| Platform \| Idea"\.$/);
});
