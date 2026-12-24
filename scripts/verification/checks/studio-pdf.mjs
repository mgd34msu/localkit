import assert from 'node:assert/strict';
import { join } from 'node:path';
import { toolCommand } from '../fixtures.mjs';
import { openStudio } from '../studio.mjs';

// Words, size and rotation of every page, read with Poppler
function pagesOf(bytes) {
  const words = toolCommand('pdftotext', ['-', '-'], bytes).toString().split('\f').slice(0, -1);
  const info = toolCommand('pdfinfo', ['-f', '1', '-l', '99', '-'], bytes).toString();
  return words.map((text, i) => {
    const [, turned] = info.match(new RegExp(`Page +${i + 1} rot: +(\\d+)`));
    const [, width, height] = info.match(new RegExp(`Page +${i + 1} size: +([\\d.]+) x ([\\d.]+)`));
    return { text: text.trim().split(/\s*\n\s*/).sort(), turned: Number(turned), size: [width, height].map(Number) };
  });
}
export const checks = [
  {
    tool: 'pdf-suite',
    name: 'deletes, turns, moves and marks pages, undoes, exports the PDF and restores it after a reload',
    flow: true,
    async run(context) {
      const samples = await context.fixtures();
      const studio = await openStudio(context, 'pdf-suite');
      const exported = async () => pagesOf((await studio.exported(() => studio.click('[data-export] >> nth=0'))).bytes);
      const [one, two, three] = ['one', 'two', 'three'].map((word) => ({ text: ['Second file, sheet ' + word], turned: 0, size: [360, 270] }));
      await studio.choose('[data-open]', join(samples, 'second.pdf'));
      await studio.at('[data-page-op=del]:enabled').waitFor();
      assert.deepEqual(await exported(), [one, two, three]);
      await studio.click('[data-page-op=del]');
      assert.deepEqual(await exported(), [two, three]);
      await studio.menu('Edit', 'undo');
      assert.deepEqual(await exported(), [one, two, three]);
      await studio.menu('Page', 'right');
      await studio.menu('Page', 'rotr');
      await studio.click('[data-page-prev]');
      await studio.click('[data-pdf-tool=text]');
      await studio.fill('[data-anno-text]', 'Approved');
      const page = await studio.at('[data-preview]').boundingBox();
      await studio.page.mouse.click(page.x + page.width * 0.2, page.y + page.height * 0.3);
      const done = await exported();
      assert.deepEqual(done, [{ ...two, text: ['Approved', ...two.text] }, { ...one, turned: 90 }, three]);
      await studio.reload(/^Restored your autosaved PDF\.$/);
      assert.deepEqual(await exported(), done);
      await studio.leave();
    },
  },
];
