// On a phone the place on which someone draws or drags stays where it is while the finger is down. A line above it that gets
// longer meanwhile, such as the size of the new shape, must not push it.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { openStudio } from '../studio.mjs';

const phones = [320, 360, 390, 412, 430];

// Draws from one place of `area` to another, and says how far `area` moved in the page meanwhile.
async function moved(page, area, from, to) {
  const node = page.locator('#tool-widget').locator(area).first();
  // The middle of the way is in the middle of the window, so that no edge of the window makes the page scroll.
  await node.evaluate((node, share) => { const box = node.getBoundingClientRect(); scrollBy(0, box.top + box.height * share - innerHeight / 2); }, (from[1] + to[1]) / 2);
  await page.waitForTimeout(150);
  const place = () => node.evaluate((node) => { const { left, top } = node.getBoundingClientRect(); return [left + scrollX, top + scrollY]; });
  const box = await node.boundingBox(), [left, top] = await place(), steps = 6, far = [0, 0];
  const go = (share) => page.mouse.move(box.x + box.width * (from[0] + (to[0] - from[0]) * share), box.y + box.height * (from[1] + (to[1] - from[1]) * share));
  await go(0);
  await page.mouse.down();
  for (let step = 1; step <= steps; step++) {
    await go(step / steps);
    await page.waitForTimeout(40);
    const now = await place();
    far[0] = Math.max(far[0], Math.abs(now[0] - left));
    far[1] = Math.max(far[1], Math.abs(now[1] - top));
  }
  await page.mouse.up();
  return far.map((value) => Math.round(value * 10) / 10);
}
// A moment after the window has another size, a Studio draws its page again.
async function settled(node) {
  for (let last = '', since = Date.now(); Date.now() - since < 400;) {
    const now = await node.evaluate((node) => { const { left, top, width } = node.getBoundingClientRect(); return [left, top, width].join(); });
    if (now !== last) [last, since] = [now, Date.now()];
    await node.page().waitForTimeout(50);
  }
}
const widthOf = (page, area) => page.locator('#tool-widget').locator(area).first().evaluate((node) => node.getBoundingClientRect().width);
// `drawnAnew` is a part that has another width in every window. A slow computer draws it long after the window has changed.
const stays = (tool, name, prepare, ways, drawnAnew) => ({
  tool,
  name: `on a phone ${name}`,
  timeout: 90000,
  async run(context) {
    const open = (options) => context.open({ ...options, viewport: { width: phones[0], height: 780 }, context: { hasTouch: true, isMobile: true } });
    const studio = await openStudio({ ...context, open }, tool), { page } = studio, wrong = [];
    await prepare(studio, context);
    for (const width of phones) {
      const last = drawnAnew && width !== phones[0] ? await widthOf(page, drawnAnew) : null;
      await page.setViewportSize({ width, height: 780 });
      for (const since = Date.now(); last !== null && await widthOf(page, drawnAnew) === last; await page.waitForTimeout(50)) assert.ok(Date.now() - since < 30000, `${drawnAnew} still has ${last} pixels`);
      await settled(page.locator('#tool-widget').locator(Object.values(ways)[0].area).first());
      for (const [way, { before, area, from = [0.3, 0.3], to = [0.7, 0.7] }] of Object.entries(ways)) {
        await before?.(studio);
        const far = await moved(page, area, from, to);
        if (far.some(Boolean)) wrong.push(`${width} pixels, ${way}: ${far.join(' and ')}`);
      }
    }
    assert.deepEqual(wrong, []);
  },
});

const drawing = (tool, from, to) => ({
  area: '[data-stage]',
  from,
  to,
  async before(studio) {
    // Nothing is selected at the start.
    await studio.menu('Edit', 'del');
    await studio.click(`[data-vector-tool=${tool}]`);
  },
});
// With the page scrolled so that there is room above the picture, as after choosing a tool in the list above it
const afterText = {
  tool: 'image-editor',
  name: 'on a phone the picture stays where it is when a tap has placed a text and the options of the Text tool go away',
  timeout: 90000,
  async run(context) {
    const open = (options) => context.open({ ...options, viewport: { width: phones[0], height: 780 }, context: { hasTouch: true, isMobile: true } });
    const studio = await openStudio({ ...context, open }, 'image-editor'), { page } = studio, stage = studio.at('[data-stage]'), wrong = [];
    await studio.choose('[data-open]', join(await context.fixtures(), 'photo.png'));
    await studio.says(/^Loaded/);
    for (const width of phones) {
      await page.setViewportSize({ width, height: 780 });
      await studio.click('[data-tool=text]');
      await settled(stage);
      await stage.evaluate((node) => scrollBy(0, node.getBoundingClientRect().top - 300));
      await settled(stage);
      const top = () => stage.evaluate((node) => node.getBoundingClientRect().top), before = await top(), { x, y } = await stage.boundingBox();
      assert.ok(Math.abs(before - 300) < 2, `The picture begins at ${before}`);
      await page.mouse.click(x + 60, y + 60);
      await studio.says(/^Text placed/);
      await settled(stage);
      if (Math.abs(await top() - before) > 1) wrong.push(`${width} pixels: from ${before} to ${await top()}`);
    }
    assert.deepEqual(wrong, []);
  },
};
const marking = (tool) => ({ area: '[data-preview]', before: (studio) => studio.click(`[data-pdf-tool=${tool}]`) });
export const checks = [
  stays('vector-suite', 'the artboard stays under the finger while a shape is drawn or moved', async () => {}, {
    rect: drawing('rect'),
    'moving it': { area: '[data-stage]', from: [0.5, 0.5], to: [0.3, 0.7], before: (studio) => studio.click('[data-vector-tool=select]') },
    ellipse: drawing('ellipse'),
    line: drawing('line'),
    polygon: drawing('polygon'),
  }),
  stays('social-suite', 'the design stays under the finger while another headline is chosen and moved', async (studio) => {
    await studio.click('[data-add-text]');
    await studio.fill('[data-text-str="0"]', 'A long headline for the summer');
    await studio.fill('[data-text-str="1"]', 'Go');
  }, {
    'the short one': { area: '[data-stage]', from: [0.5, 0.5], to: [0.5, 0.6] },
    'the long one': { area: '[data-stage]', from: [0.5, 0.82], to: [0.5, 0.75] },
    'the short one again': { area: '[data-stage]', from: [0.5, 0.6], to: [0.5, 0.5] },
  }),
  afterText,
  stays('pdf-suite', 'the page stays under the finger while someone draws on it', async (studio, context) => {
    await studio.choose('[data-open]', join(await context.fixtures(), 'second.pdf'));
    await studio.at('[data-page-op=del]:enabled').waitFor();
  }, Object.fromEntries(['draw', 'rect', 'ellipse', 'line', 'highlight', 'crop', 'select'].map((tool) => [tool, marking(tool)])), '[data-preview]'),
  stays('video-suite', 'the timeline and the preview stay under the finger while a clip is trimmed or cropped', async (studio, context) => {
    await studio.choose('[data-add-clips]', join(await context.fixtures(), 'film.mp4'));
    await studio.at('[data-clip="0"]').waitFor();
  }, {
    'the end of the clip': { area: '[data-clip="0"]', from: [0.97, 0.5], to: [0.6, 0.5] },
    'the start of the clip': { area: '[data-clip="0"]', from: [0.03, 0.5], to: [0.3, 0.5] },
    'the cut': { area: '[data-preview]', before: (studio) => studio.click('[data-video-tool=crop]') },
  }),
  stays('audio-suite', 'the tracks stay under the finger while a clip is moved or trimmed', async (studio, context) => {
    const samples = await context.fixtures();
    await studio.choose('[data-add-tracks]', ['sound.wav', 'tone.wav'].map((name) => join(samples, name)));
    await studio.at('[data-track-row="1"]').waitFor();
  }, {
    'the second track': { area: '[data-track-row="1"] [data-wave]', from: [0.2, 0.5], to: [0.6, 0.5] },
    'the end of the first track': { area: '[data-track-row="0"] [data-wave]', from: [0.98, 0.5], to: [0.5, 0.5] },
  }),
];
