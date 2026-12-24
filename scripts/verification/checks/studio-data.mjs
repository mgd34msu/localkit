import assert from 'node:assert/strict';
import { openStudio } from '../studio.mjs';

const people = { name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from('Name,Units\nBeta,20\nAlpha,"1,5"\nGamma,30\n') };
export const checks = [
  {
    tool: 'data-suite',
    name: 'opens a CSV file, edits, sorts, undoes, exports and restores it after a reload',
    flow: true,
    async run(context) {
      const studio = await openStudio(context, 'data-suite');
      const csv = async () => {
        const file = await studio.exported(() => studio.menu('File', 'exp:csv'));
        assert.match(file.name, /\.csv$/);
        return file.bytes.toString().trim().split(/\r?\n/);
      };
      await studio.choose('[data-open]', people);
      await studio.says(/^Loaded people\.csv — 3 rows × 2 columns\.$/);
      assert.deepEqual(await csv(), ['Name,Units', 'Beta,20', 'Alpha,"1,5"', 'Gamma,30']);
      await studio.fill('[data-cell-r="0"][data-cell-c="1"]', '25');
      await studio.click('[data-sort-head="0"]');
      assert.deepEqual(await csv(), ['Name,Units', 'Alpha,"1,5"', 'Beta,25', 'Gamma,30']);
      await studio.menu('Edit', 'undo');
      assert.deepEqual(await csv(), ['Name,Units', 'Beta,25', 'Alpha,"1,5"', 'Gamma,30']);
      await studio.menu('Edit', 'undo');
      assert.equal(await studio.value('[data-cell-r="0"][data-cell-c="1"]'), '20');
      await studio.menu('Edit', 'redo');
      await studio.reload(/^Restored your autosaved spreadsheet\.$/);
      assert.equal(await studio.value('[data-cell-r="0"][data-cell-c="1"]'), '25');
      const json = await studio.exported(() => studio.menu('File', 'exp:json'));
      assert.deepEqual(JSON.parse(json.bytes), [
        { Name: 'Beta', Units: 25 },
        { Name: 'Alpha', Units: '1,5' },
        { Name: 'Gamma', Units: 30 },
      ]);
      await studio.leave();
    },
  },
];
