import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { areas, near } from '../compare.mjs';
import { toolCommand } from '../fixtures.mjs';
import { imageDimensions, pixelData, samePixels } from '../images.mjs';
import { openStudio } from '../studio.mjs';

export const checks = [
  {
    tool: 'social-suite',
    name: 'designs a post with a picture and a headline, undoes, exports it and restores the design after a reload',
    flow: true,
    async run(context) {
      const photo = join(await context.fixtures(), 'photo.png');
      const studio = await openStudio(context, 'social-suite');
      const exported = async () => {
        const { bytes } = await studio.exported(async () => {
          await studio.click('[data-export-current]');
          await studio.click('[data-exp-current]');
        });
        await studio.at('[data-export-cancel]').click();
        return bytes;
      };
      await studio.choose('[data-subject]', photo);
      await studio.fill('[data-text-str="0"]', '');
      // Without the lines that show the safe area
      await studio.at('[data-guides]').setChecked(false, { force: true });
      // The photo fills the post. The middle part of its height stays.
      await studio.select('[data-preset]', '4');
      const plain = await exported();
      assert.deepEqual(imageDimensions(plain)[0], [1200, 627]);
      const wanted = toolCommand('magick', ['png:-', '-resize', '1200x', '-gravity', 'center', '-extent', '1200x627', 'png:-'], await readFile(photo));
      samePixels(pixelData(plain), pixelData(wanted), 3, 'The post');
      await studio.select('[data-preset]', '0');
      await studio.fill('[data-text-str="0"]', 'I I');
      await studio.fill('[data-text-color="0"]', '#ff00ff');
      const headline = async () => {
        const bytes = await exported();
        const size = imageDimensions(bytes)[0];
        assert.deepEqual(size, [1080, 1080]);
        // Two letters around the middle, at 82 % of the height, with 7 % of the height as font size
        const letters = areas({ size, bytes }, '#ff00ff', 60, 100);
        assert.equal(letters.length, 2);
        near((letters[0].left + letters[1].right) / 2, 540, 4, 'Middle of the headline');
        for (const letter of letters) {
          near((letter.top + letter.bottom) / 2, 0.82 * 1080, 14, 'Height of the headline');
          near(letter.bottom - letter.top, 0.07 * 1080 * 0.72, 7, 'Height of the letters');
        }
        return bytes;
      };
      await headline();
      await studio.select('[data-preset]', '1');
      assert.deepEqual(imageDimensions(await exported())[0], [1080, 1920]);
      await studio.menu('Edit', 'undo');
      const before = await headline();
      await studio.reload(/^Restored your autosaved design\.$/);
      assert.equal(await studio.value('[data-text-str="0"]'), 'I I');
      samePixels(pixelData(await headline()), pixelData(before), 1, 'The post after the reload');
      await studio.leave();
    },
  },
];
