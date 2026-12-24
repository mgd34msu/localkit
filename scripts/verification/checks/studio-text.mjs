import assert from 'node:assert/strict';
import { openStudio } from '../studio.mjs';

const notes = { name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Käse\n\nbread and *milk*\n') };
export const checks = [
  {
    tool: 'text-suite',
    name: 'opens a file, edits, undoes, saves text and HTML and restores the text after a reload',
    flow: true,
    async run(context) {
      const studio = await openStudio(context, 'text-suite');
      const saved = async (kind) => {
        const file = await studio.exported(() => studio.menu('File', 'save:' + kind));
        assert.equal(file.name, 'notes.' + kind);
        return file.bytes.toString();
      };
      await studio.choose('[data-open]', notes);
      await studio.says(/^Loaded notes\.md\.$/);
      await studio.click('[data-transform=Uppercase]:visible');
      assert.equal(await saved('txt'), '# KÄSE\n\nBREAD AND *MILK*\n');
      await studio.menu('Edit', 'undo');
      assert.equal(await studio.value('[data-editor]'), '# Käse\n\nbread and *milk*');
      await studio.at('[data-editor]').press('Control+End');
      await studio.page.keyboard.type('and eggs');
      await studio.menu('Edit', 'undo');
      await studio.menu('Edit', 'redo');
      const text = '# Käse\n\nbread and *milk*\nand eggs';
      assert.equal(await saved('md'), text);
      assert.match(await saved('html'), /<body>\s*<h1[^>]*>Käse<\/h1>\s*<p>bread and <em>milk<\/em>\s*and eggs<\/p>\s*<\/body>/);
      await studio.reload(/^Restored your autosaved document\.$/);
      assert.equal(await studio.value('[data-editor]'), text);
      assert.equal(await saved('txt'), text);
      await studio.leave();
    },
  },
];
