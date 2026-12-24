import assert from 'node:assert/strict';
import { toolCommand } from '../fixtures.mjs';
import { imageDimensions } from '../images.mjs';
import { openStudio } from '../studio.mjs';

// Every frame of a GIF file: its delay in hundredths of a second and its colour
function framesOf(bytes) {
  const shown = toolCommand('magick', ['gif:-', '-coalesce', '-gravity', 'center', '-crop', '1x1+0+0', '-format', '%T %[hex:p{0,0}]\\n', 'info:'], bytes);
  return shown.toString().trim().split('\n').map((line) => line.slice(0, line.indexOf(' ') + 7));
}
const [red, green, blue] = ['10 FF0000', '20 00FF00', '30 0000FF'];
export const checks = [
  {
    tool: 'gif-editor',
    name: 'opens a GIF, reverses, deletes and slows frames down, exports it and restores the frames after a reload',
    flow: true,
    async run(context) {
      const studio = await openStudio(context, 'gif-editor');
      const colours = [['10', '#f00'], ['20', '#0f0'], ['30', '#00f']].flatMap(([delay, colour]) => ['-delay', delay, 'xc:' + colour]);
      const buffer = toolCommand('magick', ['-size', '64x48', ...colours, 'gif:-']);
      const exported = async (action) => (await studio.exported(action)).bytes;
      await studio.choose('[data-gif-file]', { name: 'traffic.gif', mimeType: 'image/gif', buffer });
      await studio.says(/^3 frames · 64×48 · 0\.6s loop/);
      await studio.menu('View', 'playpause');
      const bytes = await exported(() => studio.menu('File', 'export'));
      assert.deepEqual(framesOf(bytes), [red, green, blue]);
      assert.deepEqual(imageDimensions(bytes)[0], [64, 48]);
      await studio.menu('Edit', 'reverse');
      assert.deepEqual(framesOf(await exported(() => studio.click('[data-export]'))), [blue, green, red]);
      // This Studio has no Undo. Turning the frames around again does the same.
      await studio.menu('Edit', 'reverse');
      await studio.click('[data-duplicate="0"]');
      await studio.click('[data-delete="0"]');
      await studio.click('[data-delete="1"]');
      await studio.fill('[data-delay="1"]', 500);
      await studio.says(/^2 frames · 64×48 · 0\.6s loop/);
      await studio.click('[data-move="1"][data-dir="-1"]');
      assert.deepEqual(framesOf(await exported(() => studio.click('[data-export]'))), ['50 0000FF', red]);
      await studio.reload(/^Restored your autosaved GIF \(2 frames\)\.$/);
      assert.deepEqual(framesOf(await exported(() => studio.click('[data-export]'))), ['50 0000FF', red]);
      await studio.leave();
    },
  },
];
