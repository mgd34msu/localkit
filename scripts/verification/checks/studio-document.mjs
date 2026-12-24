import assert from 'node:assert/strict';
import { toolCommand } from '../fixtures.mjs';
import { openStudio } from '../studio.mjs';

const wordsOf = (bytes) => toolCommand('pdftotext', ['-layout', '-', '-'], bytes).toString().replace(/\s+/g, ' ');
export const checks = [
  {
    tool: 'document-suite',
    name: 'writes an invoice, undoes a change, exports the PDF and restores the invoice after a reload',
    flow: true,
    async run(context) {
      const studio = await openStudio(context, 'document-suite');
      const invoice = async () => {
        const { bytes } = await studio.exported(() => studio.click('[data-generate]'));
        assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
        return wordsOf(bytes);
      };
      // 2 × 10.50 + 3 × 4.00 = 33.00, less a tenth 29.70, with 20 % tax 35.64
      const right = (text) => {
        for (const part of ['INV-77', 'Example Workshop', 'Repair', '21.00', 'Cable', '12.00', '33.00', '3.30', '5.94', '35.64'])
          assert.ok(text.includes(part), `The PDF does not contain ${part}: ${text}`);
      };
      await studio.fill('[data-identifier]', 'INV-77');
      await studio.fill('[data-sender]', 'Example Workshop');
      const item = async (row, name, quantity, price) => {
        await studio.fill(`[data-item-desc="${row}"]`, name);
        await studio.fill(`[data-item-qty="${row}"]`, quantity);
        await studio.fill(`[data-item-price="${row}"]`, price);
      };
      await item(0, 'Repair', 2, 10.5);
      await studio.click('[data-add-item]');
      await item(1, 'Cable', 3, 4);
      await studio.fill('[data-discount]', 10);
      await studio.fill('[data-tax]', 20);
      right(await invoice());
      await studio.click('[data-item-del="1"]');
      assert.doesNotMatch(await invoice(), /Cable/);
      await studio.menu('Edit', 'undo');
      right(await invoice());
      await studio.reload(/^Restored your autosaved document\.$/);
      assert.equal(await studio.value('[data-item-desc="1"]'), 'Cable');
      right(await invoice());
      await studio.leave();
    },
  },
];
