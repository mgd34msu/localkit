import assert from 'node:assert/strict';
import { areas, near } from '../compare.mjs';
import { imageDimensions } from '../images.mjs';
import { openStudio } from '../studio.mjs';

const drawing = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="400" height="300">
<rect x="20" y="30" width="100" height="60" fill="#ff0000"/></svg>`;
const file = { name: 'drawing.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(drawing) };
// Name, place and colour of every shape of an SVG file
const shapesOf = (bytes) =>
  [...bytes.toString().matchAll(/<(rect|ellipse|line|path|polygon|text)\b([^>]*)>/g)].map(([, name, rest]) => ({
    name,
    ...Object.fromEntries([...rest.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value])),
  }));
export const checks = [
  {
    tool: 'vector-suite',
    name: 'opens an SVG file, draws, undoes, exports SVG and PNG and restores the shapes after a reload',
    flow: true,
    async run(context) {
      const studio = await openStudio(context, 'vector-suite');
      const svg = async () => {
        const { bytes } = await studio.exported(() => studio.menu('File', 'exp:svg'));
        assert.match(bytes.toString(), /viewBox="0 0 400 300"/);
        return shapesOf(bytes);
      };
      await studio.choose('[data-open]', file);
      // The empty artboard is a canvas as well.
      await studio.at('[role=status]').filter({ hasText: /^Imported drawing\.svg/ }).first().waitFor();
      const [opened, ...others] = await svg();
      assert.equal(others.length, 0);
      assert.deepEqual([opened.x, opened.y, opened.width, opened.height, opened.fill], ['20', '30', '100', '60', '#ff0000']);
      await studio.click('[data-vector-tool=ellipse]');
      await studio.drag('[data-stage]', [0.5, 0.5], [0.75, 0.8]);
      await studio.click('[data-vector-tool=rect]');
      await studio.drag('[data-stage]', [0.1, 0.7], [0.2, 0.9]);
      assert.deepEqual((await svg()).map((shape) => shape.name), ['rect', 'ellipse', 'rect']);
      await studio.menu('Edit', 'undo');
      const drawn = await svg();
      assert.deepEqual(drawn.map((shape) => shape.name), ['rect', 'ellipse']);
      const ellipse = { cx: 250, cy: 195, rx: 50, ry: 45 };
      for (const [key, value] of Object.entries(ellipse)) near(Number(drawn[1][key]), value, 1.5, key);
      const png = (await studio.exported(() => studio.menu('File', 'exp:png'))).bytes;
      const [size] = imageDimensions(png);
      const scale = size[0] / 400;
      assert.equal(size[1], 300 * scale);
      const [red] = areas({ size, bytes: png }, '#ff0000');
      assert.deepEqual([red.left, red.top, red.right + 1, red.bottom + 1], [20, 30, 120, 90].map((value) => value * scale));
      const [round] = areas({ size, bytes: png }, drawn[1].fill, 24, 400);
      near((round.left + round.right) / 2 / scale, ellipse.cx, 2, 'Middle of the ellipse in the PNG file');
      await studio.reload();
      assert.deepEqual(await svg(), drawn);
      await studio.leave();
    },
  },
];
