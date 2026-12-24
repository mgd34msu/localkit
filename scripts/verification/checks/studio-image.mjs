import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { areas, near } from '../compare.mjs';
import { toolCommand } from '../fixtures.mjs';
import { imageDimensions, pixelData, samePixels } from '../images.mjs';
import { openStudio } from '../studio.mjs';

export const checks = [
  {
    tool: 'image-editor',
    name: 'inverts a photo, undoes, draws a shape, exports the picture and restores it after a reload',
    flow: true,
    async run(context) {
      const photo = join(await context.fixtures(), 'photo.png');
      const studio = await openStudio(context, 'image-editor');
      const size = [384, 256];
      const exported = async () => {
        const { name, bytes } = await studio.exported(async () => {
          await studio.menu('File', 'export');
          await studio.click('[data-export]');
        });
        await studio.at('[data-export-close]').click();
        assert.equal(name, 'edited-image.png');
        assert.deepEqual(imageDimensions(bytes)[0], size);
        return bytes;
      };
      const source = await readFile(photo);
      await studio.choose('[data-open]', photo);
      await studio.says(/^Loaded/);
      samePixels(pixelData(await exported()), pixelData(source), 0, 'The opened photo');
      await studio.menu('Adjustment', 'adjustments');
      await studio.click('[data-effect=Invert]');
      await studio.click('[data-apply-adjust]');
      await studio.click('[data-adjust-close]');
      const inverted = toolCommand('magick', ['png:-', '-channel', 'RGB', '-negate', 'png:-'], source);
      samePixels(pixelData(await exported()), pixelData(inverted), 1, 'The inverted photo');
      await studio.menu('Edit', 'undo');
      samePixels(pixelData(await exported()), pixelData(source), 0, 'The photo after Undo');
      await studio.click('[data-tool=rect]');
      await studio.at('[data-shape-fill]').fill('#ff0000');
      await studio.at('[data-shape-width]').fill('0');
      await studio.drag('[data-stage]', [0.25, 0.25], [0.5, 0.75]);
      const drawn = await exported();
      const [shape] = areas({ size, bytes: drawn }, '#ff0000', 24, 1000);
      for (const [side, value] of [['left', 96], ['top', 64], ['right', 191], ['bottom', 191]]) near(shape[side], value, 2, side);
      await studio.reload(/^Restored your autosaved image\.$/);
      samePixels(pixelData(await exported()), pixelData(drawn), 0, 'The picture after the reload');
      await studio.leave();
    },
  },
];
