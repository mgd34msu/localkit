// Invoice tools, amounts, default dates, and Document Studio: totals, undo, autosave and opened documents.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipReader, ZipWriter } from '@zip.js/zip.js';

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
function pdfText(bytes, ...options) {
  const folder = mkdtempSync(join(tmpdir(), 'localkit-pdf-'));
  try {
    writeFileSync(join(folder, 'a.pdf'), bytes);
    return execFileSync('pdftotext', [...options, join(folder, 'a.pdf'), '-']).toString();
  } finally { rmSync(folder, { recursive: true, force: true }); }
}
const squeeze = (text) => text.replace(/\s+/g, ' ').trim();
const STATUS = '.document-studio [role=status]';
const says = (page, pattern) => page.waitForFunction(([selector, source]) => new RegExp(source).test(document.querySelector(selector)?.textContent || ''), [STATUS, pattern.source], { timeout: 20000 })
  .catch(async () => assert.fail(`The status line says "${await page.textContent(STATUS)}" instead of ${pattern}`));
const setField = (page, name, value) => page.locator(`[data-${name}]`).evaluate((node, text) => {
  node.focus();
  node.value = text;
  for (const type of ['input', 'change']) node.dispatchEvent(new Event(type, { bubbles: true }));
  node.blur();
}, value);
const values = (page, ...names) => Promise.all(names.map((name) => page.locator(`[data-${name}]`).first().inputValue()));
const descriptions = (page) => page.locator('[data-item-desc]').evaluateAll((nodes) => nodes.map((node) => node.value));
const press = (page, selector) => page.locator(selector).first().evaluate((node) => node.click());
const totals = async (page) => (await page.textContent('[data-totals]')).replace(/.*Total /, '');
// Reloads after the autosave has had its time.
async function comeBack(page) {
  await wait(3000);
  await page.reload();
  await says(page, /^Restored/);
}
async function makePdf(page, button = '[data-generate]') {
  await press(page, button);
  await says(page, /^(Generated|Could not|Pack failed)/);
  const link = page.locator('[data-export-result] a').first();
  assert.ok(await link.count(), await page.textContent(STATUS));
  return { name: await link.getAttribute('download'), bytes: Buffer.from(await link.evaluate(async (node) => Array.from(new Uint8Array(await (await fetch(node.href)).arrayBuffer())))) };
}
const openSpec = (page, name, value) => page.locator('[data-open-spec]').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)) });
const SPEC = {
  template: 'quote', docTitle: 'Offer', identifier: 'Q-7', date: '2026-02-03', currency: 'EUR', paper: 'A4', landscape: false, sender: 'Acme', recipient: 'Zeta', items: [{ description: 'Desk', qty: '2', price: '10.00' }],
  discount: '0', tax: '0', notes: 'Net 30', headerText: '', watermarkText: '', watermarkOpacity: '10', footerText: '', accent: '#2f5d3a',
};
const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAGYktHRAD/AP8A/6C9p5MAAAAHdElNRQfqDBgQBiq6kc0VAAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDI2LTEyLTI0VDE2OjA2OjQyKzAwOjAwTJKMugAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyNi0xMi0yNFQxNjowNjo0MiswMDowMD3PNAYAAAAodEVYdGRhdGU6dGltZXN0YW1wADIwMjYtMTItMjRUMTY6MDY6NDIrMDA6MDBq2hXZAAAAEElEQVQI12P8z4AATAxEcQAz0QEH8e1QIgAAAABJRU5ErkJggg==', 'base64');
const pictures = (bytes) => bytes.toString('latin1').split('/Subtype /Image').length - 1;

export const checks = [
  {
    tool: 'invoice-generator',
    name: 'LK-454 LK-455 invoice lines add up to the total, and a price that a comma splits is refused',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('invoice-generator', { items: 'Design,1.5,33.33\nReview,1.5,33.33\nLaptop, 1, "1,899.00"', tax: '7.25', discount: '5' });
      assert.match(squeeze(pdfText(result.files[0].bytes, '-layout')), /\$50\.00 Review 1\.5 \$33\.33 \$50\.00 Laptop 1 \$1,899\.00 \$1,899\.00 Subtotal \$1,999\.00 Discount \$99\.95 Tax \$137\.68 Total \$2,036\.73/);
      assert.equal(result.stats.Total, '$2,036.73');
      const refused = await session.runTool('invoice-generator', { items: 'Laptop,3,1,899.00' });
      assert.match(refused.error || '', /Line 1, "Laptop": 4 values instead of 3/);
      assert.equal(refused.files.length, 0);
    },
  },
  {
    tool: 'recurring-invoice-pack',
    name: 'LK-455 the pack total is the sum of the printed totals',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('recurring-invoice-pack', { amount: '10.10', tax: '7.5', count: '3', startMonth: '2026-11' });
      assert.equal(result.stats['Pack total'], '$32.58');
    },
  },
  {
    tool: 'bank-statement-normalizer',
    name: 'LK-141 LK-142 debits and credits come from their own columns, and rows that cannot be read are named',
    async run({ open }) {
      const session = await open();
      const input = 'Date,Description,Debit,Credit,Balance\n2026-01-01,Pay,,"3,100.00",5000\n2026-01-02,Rent,"1,800.00",,3200\n2026-01-03,Odd,abc,,1';
      const result = await session.runTool('bank-statement-normalizer', { input, debitCredit: true, amountCol: 'Debit', balanceCol: 'Balance' });
      assert.deepEqual(result.table.map((row) => row.slice(2)), [['3100', '5000'], ['-1800', '3200'], ['', '1']]);
      assert.match(result.content, /Line 4: 2026-01-03, Odd, abc, , 1.*abc is not an amount/);
      const one = await session.runTool('bank-statement-normalizer', { input: 'Date,Description,Amount\n1,a,"-7,25"\n2,b,(30.00)\n3,c,30.00-\n4,d,30.00 DR', debitCredit: false, amountCol: 'Amount', balanceCol: '' });
      assert.deepEqual(one.table.map((row) => row[2]), ['-7.25', '-30', '-30', '-30']);
    },
  },
  {
    tool: 'bank-statement-normalizer',
    name: 'LK-141 a preset of version 1.1.0, where the balance field named the credit column, still works',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('bank-statement-normalizer');
      const input = 'Date,Description,Debit,Credit\n1,Pay,,2500.00\n2,Rent,900,';
      await page.evaluate((text) => localStorage.setItem('localkit:draft:bank-statement-normalizer', JSON.stringify({ input: text, dateCol: 'Date', descCol: 'Description', amountCol: 'Debit', balanceCol: 'Credit', debitCredit: true })), input);
      await page.reload();
      await page.waitForFunction(() => document.querySelector('#tool-form [name=debitCredit]')?.checked);
      assert.deepEqual(await page.locator('#tool-form').evaluate((form) => [form.elements.creditCol?.value, form.elements.balanceCol.value]), ['Credit', '']);
      await page.click('#run');
      await page.waitForSelector('#result tbody tr');
      assert.deepEqual(await page.locator('#result tbody tr').evaluateAll((rows) => rows.map((row) => row.cells[2].textContent)), ['2500', '-900']);
    },
  },
  {
    tool: 'billable-report',
    name: 'LK-143 LK-496 the billable report has four cells in every line and names what it cannot read',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('billable-report', { input: 'Client,Date,Hours,Rate\n"Smith, Jones LLC",2026-01-05,30,$50' });
      assert.equal(result.files[0].bytes.toString(), 'Client,Entries,Hours,Amount\n"Smith, Jones LLC",1,30,1500.00\n');
      const refused = await session.runTool('billable-report', { input: 'Client,Date,Hours,Rate\nBob,2026-01-05,2h,50' });
      assert.match(refused.error || '', /Line 2: "2h" is not a number for the hours/);
    },
  },
  {
    tool: 'break-even-calculator',
    name: 'LK-859 LK-860 break-even units and late fees are exact',
    async run({ open }) {
      const session = await open();
      const point = await session.runTool('break-even-calculator', { cost: '100', variable: '1.1', price: '1.2' });
      assert.deepEqual([point.stats.Units, point.stats.Revenue], ['1000', '1200']);
      const fee = await session.runTool('late-fee-calculator', { amount: '1005', days: '5', rate: '7.3' });
      assert.deepEqual([fee.stats['Late fee'], fee.stats.Total, fee.stats['Fee text']], ['1.01', '1006.01', '$1.01 at 7.3% per year']);
    },
  },
  ...[['America/Los_Angeles', '2027-01-01T05:30:00Z', '2026-12-31', '2027-01-01'], ['Pacific/Auckland', '2026-12-31T11:30:00Z', '2027-01-01', '2027-01-02']].map(([timezoneId, instant, day, next]) => ({
    tool: 'document-suite',
    name: `LK-134 LK-381 LK-490 default dates are the local day in ${timezoneId}`,
    async run({ open }) {
      const session = await open({ context: { timezoneId } });
      const { page } = session;
      await page.clock.setFixedTime(new Date(instant));
      const field = (name) => page.locator(`#tool-form [name="${name}"]`).inputValue();
      for (const [id, name] of [['invoice-generator', 'date'], ['invoice-hours', 'date'], ['age-calculator', 'end'], ['meeting-window-finder', 'date'], ['recurring-invoice-pack', 'startMonth']]) {
        await session.openTool(id);
        assert.equal(await field(name), name === 'startMonth' ? day.slice(0, 7) : day, id);
      }
      await session.openTool('budget-tracker');
      await page.fill('[data-label]', 'Coffee');
      await page.fill('[data-amount]', '4');
      await page.click('[data-add]');
      assert.match(await page.textContent('[data-list]'), new RegExp(day));
      await session.openTool('countdown-board');
      assert.match(await page.inputValue('[data-when]'), new RegExp(`^${day.slice(0, 4) === '2026' ? '2027-01-07' : '2027-01-08'}`));
      await session.openTool('document-suite');
      assert.deepEqual(await values(page, 'date', 'start-month'), [day, day.slice(0, 7)]);
      await press(page, '[data-create-go]');
      await says(page, /^Created/);
      assert.deepEqual(await values(page, 'date'), [day]);
      // The same page the day after.
      await page.clock.setFixedTime(new Date(new Date(instant).getTime() + 86400000));
      await page.evaluate(() => { location.hash = '#/tool/add-days'; });
      await page.waitForFunction(() => /tool\/add-days/.test(location.hash) && document.querySelector('#tool-form [name=days]'));
      assert.equal(await field('start'), next, 'without loading the page again');
    },
  })),
  {
    tool: 'document-suite',
    name: 'LK-075 removed, added, copied and moved items, the template and a new document are saved',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('document-suite');
      await setField(page, 'item-desc="0"', 'Keep');
      await press(page, '[data-item-dup="0"]');
      await setField(page, 'item-desc="1"', 'Drop');
      await comeBack(page);
      assert.deepEqual(await descriptions(page), ['Keep', 'Drop']);
      await press(page, '[data-item-del="1"]');
      await comeBack(page);
      assert.deepEqual(await descriptions(page), ['Keep']);
      await press(page, '[data-add-item]');
      await press(page, '[data-item-up="1"]');
      await press(page, '[data-menu-action="tpl:credit-note"]');
      await comeBack(page);
      assert.deepEqual([await descriptions(page), ...await values(page, 'template')], [['', 'Keep'], 'credit-note']);
      await setField(page, 'recipient', 'Old Client Ltd');
      await press(page, '[data-create-go]');
      await comeBack(page);
      assert.deepEqual([await descriptions(page), ...await values(page, 'recipient')], [['Design services', 'Hosting (monthly)'], 'Example Client\n456 Oak Avenue\nSpringfield']);
    },
  },
  {
    tool: 'text-suite',
    name: 'LK-075 Text Studio saves a Tab and a new file name',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('text-suite');
      const editor = page.locator('#tool-widget textarea').first();
      await editor.fill('xyz');
      await wait(2500);
      await editor.focus();
      await page.keyboard.press('Control+Home');
      await page.keyboard.press('Tab');
      const indented = await editor.inputValue();
      assert.match(indented, /^\s+xyz$/);
      await page.waitForFunction((text) => JSON.parse(localStorage.getItem('localkit:autosave-text')).text === text, indented, { timeout: 6000 });
      await page.locator('[data-save-name]').evaluate((node) => { node.value = 'my-report'; node.dispatchEvent(new Event('change', { bubbles: true })); });
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('localkit:autosave-text')).name === 'my-report', null, { timeout: 6000 });
    },
  },
  ...[false, true].map((plainHttp) => ({
    tool: 'document-suite',
    name: `LK-382 pictures, the recurring pack, an empty number and an empty date come back${plainHttp ? ' over plain HTTP' : ''}`,
    async run({ open }) {
      const session = await open({ plainHttp });
      const page = await session.openTool('document-suite');
      await page.locator('[data-logo-image]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PICTURE });
      await page.locator('[data-watermark-image]').setInputFiles({ name: 'mark.png', mimeType: 'image/png', buffer: PICTURE });
      for (const [name, value] of [['identifier', ''], ['date', ''], ['start-month', '2027-03'], ['months', '7'], ['prefix', 'ZZ-'], ['watermark-opacity', '25']]) await setField(page, name, value);
      await comeBack(page);
      assert.deepEqual(await values(page, 'identifier', 'date', 'start-month', 'months', 'prefix', 'watermark-opacity'), ['', '', '2027-03', '7', 'ZZ-', '25']);
      assert.deepEqual(await page.evaluate(() => ['logo', 'watermark'].map((part) => document.querySelector(`[data-${part}-image]`).files[0]?.name)), ['logo.png', 'mark.png']);
      const { bytes } = await makePdf(page);
      assert.ok(pictures(bytes) >= 2, `${pictures(bytes)} pictures in the PDF`);
      assert.doesNotMatch(pdfText(bytes), /#|20\d\d-/);
      await press(page, '[data-remove-picture=logo]');
      await comeBack(page);
      assert.deepEqual(await page.evaluate(() => ['logo', 'watermark'].map((part) => document.querySelector(`[data-${part}-image]`).files.length)), [0, 1]);
    },
  })),
  {
    tool: 'document-suite',
    name: 'LK-382 a document that version 1.1.0 has saved comes back with its empty number and date',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('document-suite');
      await page.goto('about:blank');
      await page.goto(session.origin + '/#/');
      await page.evaluate((spec) => localStorage.setItem('localkit:autosave-document', JSON.stringify(spec)), { ...SPEC, identifier: '', date: '' });
      await session.openTool('document-suite');
      await says(page, /^Restored/);
      assert.deepEqual([await descriptions(page), ...await values(page, 'identifier', 'date', 'doc-title', 'currency', 'prefix')], [['Desk'], '', '', 'Offer', 'EUR', 'INV']);
    },
  },
  {
    tool: 'document-suite',
    name: 'LK-383 a file that is no document changes nothing, and the message says why',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('document-suite');
      await openSpec(page, 'offer.json', SPEC);
      await says(page, /^Spec loaded from offer\.json\.$/);
      const before = [...await values(page, 'sender', 'notes', 'currency', 'template'), ...await descriptions(page)];
      assert.deepEqual(before, ['Acme', 'Net 30', 'EUR', 'quote', 'Desk']);
      for (const [name, value, message] of [['package.json', { name: 'x', version: '1' }, /it has no line items/], ['list.json', [1, 2, 3], /it has no line items/], ['sek.json', { ...SPEC, sender: 'Zed', currency: 'SEK' }, /currency is "SEK"/], ['text.json', 'hello', /not a JSON file/]]) {
        await openSpec(page, name, value);
        await says(page, new RegExp(`^Could not open ${name}\\. .*${message.source}.* Your document is unchanged\\.$`));
        assert.deepEqual([...await values(page, 'sender', 'notes', 'currency', 'template'), ...await descriptions(page)], before, name);
      }
      await press(page, '[data-add-item]');
      assert.deepEqual(await descriptions(page), ['Desk', '']);
      assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
    },
  },
  {
    tool: 'document-suite',
    name: 'LK-384 LK-791 Undo takes back one step at a time',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('document-suite');
      const title = page.locator('[data-doc-title]'), number = page.locator('[data-identifier]'), undo = page.locator('[data-undo-btn]');
      await number.fill('INV-77');
      await title.click();
      await page.keyboard.type('My titel');
      for (let i = 0; i < 10 && await title.inputValue(); i++) await page.keyboard.press('Control+z');
      assert.deepEqual([await title.inputValue(), await number.inputValue()], ['', 'INV-77'], 'the keyboard');
      await title.click();
      await page.keyboard.type('Second');
      await undo.click();
      assert.deepEqual([await title.inputValue(), await number.inputValue()], ['', 'INV-77'], 'the button');
      await undo.click();
      assert.equal(await number.inputValue(), '001');
      // A field that was only clicked is not a step.
      await title.click();
      await page.click('[data-add-item]');
      await page.fill('[data-item-desc="1"]', 'New');
      await undo.click();
      assert.deepEqual(await descriptions(page), ['Example item', '']);
      await undo.click();
      assert.deepEqual(await descriptions(page), ['Example item']);
      await page.click('[data-redo-btn]');
      await page.click('[data-redo-btn]');
      assert.deepEqual(await descriptions(page), ['Example item', 'New']);
    },
  },
  {
    tool: 'document-suite',
    name: 'LK-385 item values of an opened document are text, not markup',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('document-suite');
      const link = '1"><a href="https://example.com" data-injected style="position:fixed;inset:0">x</a>';
      await openSpec(page, 'offer.json', { ...SPEC, items: [{ description: 'Say &quot;hi&quot; &copy;', qty: link, price: '<b data-injected>2</b>' }] });
      await says(page, /^Spec loaded/);
      assert.equal(await page.locator('[data-injected]').count(), 0);
      assert.deepEqual(await values(page, 'item-desc="0"', 'item-qty="0"'), ['Say &quot;hi&quot; &copy;', link]);
      await press(page, '[data-generate]');
      await says(page, /^Could not generate: Item 1 \(Say &quot;hi&quot; &copy;\): .* is not a quantity\.$/);
    },
  },
  {
    tool: 'document-suite',
    name: 'LK-455 Document Studio shows and prints totals that add up, reads 1,899.00 and names what it cannot read',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('document-suite');
      await setField(page, 'item-qty="0"', '2.5');
      await setField(page, 'item-price="0"', '19.99');
      await press(page, '[data-item-dup="0"]');
      const amounts = await page.locator('[data-item-amount]').allTextContents();
      assert.equal(await totals(page), `$${(amounts.reduce((sum, amount) => sum + Math.round(Number(amount.slice(1)) * 100), 0) / 100).toFixed(2)}`);
      assert.equal(await totals(page), '$99.96');
      await page.fill('[data-item-price="1"]', '1,899.00');
      await page.fill('[data-item-qty="1"]', '1');
      assert.equal(await totals(page), '$1,948.98');
      await setField(page, 'doc-title', 'Счёт 5');
      const { name, bytes } = await makePdf(page);
      assert.equal(name, 'счёт-5.pdf');
      assert.match(squeeze(pdfText(bytes, '-layout')), /Subtotal \$1,948\.98 Discount \$0\.00 Tax \$0\.00 Total \$1,948\.98/);
      await page.fill('[data-item-price="1"]', '1,899.oo');
      assert.equal(await page.textContent('[data-item-amount="1"]'), '—');
      await press(page, '[data-generate]');
      await says(page, /^Could not generate: Item 2 \(Example item\): "1,899\.oo" is not a unit price\.$/);
    },
  },
  {
    tool: 'document-suite',
    name: 'LK-455 the monthly pack holds a document per month, and Undo also takes back a chosen logo',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('document-suite');
      const logo = () => page.evaluate(() => document.querySelector('[data-logo-image]').files.length);
      await page.locator('[data-logo-image]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PICTURE });
      await press(page, '[data-undo-btn]');
      assert.equal(await logo(), 0);
      await press(page, '[data-redo-btn]');
      assert.equal(await logo(), 1);
      for (const [name, value] of [['item-qty="0"', '1.5'], ['item-price="0"', '33.33'], ['start-month', '2026-12'], ['months', '2'], ['prefix', 'a/b']]) await setField(page, name, value);
      await press(page, '[data-item-dup="0"]');
      const { bytes } = await makePdf(page, '[data-export-pack]');
      const reader = new ZipReader(new Uint8ArrayReader(new Uint8Array(bytes)));
      const entries = await reader.getEntries();
      assert.deepEqual(entries.map((entry) => entry.filename), ['a-b-2026-12.pdf', 'a-b-2027-01.pdf']);
      const pdf = Buffer.from(await entries[1].getData(new Uint8ArrayWriter(), { useWebWorkers: false }));
      assert.match(squeeze(pdfText(pdf, '-layout')), /#A\/B-2027-01 · 2027-01-01 .*\$50\.00 .*\$50\.00 Subtotal \$100\.00 .*Total \$100\.00/);
      assert.ok(pictures(pdf) >= 1);
    },
  },
  {
    tool: 'markdown-to-pdf',
    name: 'the alignment of table columns is kept in PDFs from Markdown and HTML',
    async run({ open }) {
      const session = await open();
      const edges = (result, ...words) => {
        const all = [...pdfText(result.files[0].bytes, '-bbox').matchAll(/xMin="([\d.]+)" yMin="[\d.]+" xMax="([\d.]+)" yMax="[\d.]+">([^<]*)</g)];
        return words.map((word) => { const [, left, right] = all.find((item) => item[3] === word); return { left: +left, right: +right }; });
      };
      const [long, short, head, plain, text] = edges(await session.runTool('markdown-to-pdf', { input: '| Ware | Preis |\n| --- | ---: |\n| apple | 1.234,50 |\n| fig | 7 |' }), '1.234,50', '7', 'Preis', 'apple', 'Ware');
      assert.ok(Math.abs(long.right - short.right) < 0.5 && Math.abs(long.right - head.right) < 0.5 && long.right > 540, JSON.stringify([long, short, head]));
      assert.ok(Math.abs(plain.left - text.left) < 0.5);
      const [a, b, c] = edges(await session.runTool('html-to-pdf', { input: '<table><tr><td>x</td><td style="text-align:right">1234567</td></tr><tr><td>y</td><td align="right">8</td></tr><tr><td>z</td><td style="text-align:center">mid</td></tr></table>' }), '1234567', '8', 'mid');
      assert.ok(Math.abs(a.right - b.right) < 0.5, JSON.stringify([a, b]));
      assert.ok(Math.abs((c.left + c.right) / 2 - 435) < 6, JSON.stringify(c));
    },
  },
  {
    tool: 'docx-to-pdf',
    name: 'a Word heading 6 with a number of the sixth level stays a heading',
    async run({ open }) {
      const main = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', packaged = 'http://schemas.openxmlformats.org/package/2006/';
      const part = (name, type) => `<Override PartName="/word/${name}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${type}+xml"/>`;
      const files = {
        '[Content_Types].xml': `<Types xmlns="${packaged}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>${part('document', 'document.main')}${part('styles', 'styles')}${part('numbering', 'numbering')}</Types>`,
        '_rels/.rels': `<Relationships xmlns="${packaged}relationships"><Relationship Id="r1" Type="${office}/officeDocument" Target="word/document.xml"/></Relationships>`,
        'word/_rels/document.xml.rels': `<Relationships xmlns="${packaged}relationships"><Relationship Id="r1" Type="${office}/numbering" Target="numbering.xml"/><Relationship Id="r2" Type="${office}/styles" Target="styles.xml"/></Relationships>`,
        'word/styles.xml': `<w:styles ${main}>${[1, 2, 3, 4, 5, 6].map((i) => `<w:style w:type="paragraph" w:styleId="Heading${i}"><w:name w:val="heading ${i}"/></w:style>`).join('')}</w:styles>`,
        'word/numbering.xml': `<w:numbering ${main}><w:abstractNum w:abstractNumId="0">${[0, 1, 2, 3, 4, 5].map((i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="${Array.from({ length: i + 1 }, (_, j) => '%' + (j + 1)).join('.')}"/></w:lvl>`).join('')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
        'word/document.xml': `<w:document ${main}><w:body>${[1, 2, 3, 4, 5, 6].map((i) => `<w:p><w:pPr><w:pStyle w:val="Heading${i}"/><w:numPr><w:ilvl w:val="${i - 1}"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Level${i}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`,
      };
      const writer = new ZipWriter(new Uint8ArrayWriter());
      for (const [name, content] of Object.entries(files)) await writer.add(name, new TextReader('<?xml version="1.0" encoding="UTF-8"?>' + content), { useWebWorkers: false });
      const session = await open();
      const result = await session.runTool('docx-to-pdf', { files: { name: 'heads.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from(await writer.close()) } });
      const text = pdfText(result.files[0].bytes, '-bbox');
      const left = (word) => Number(new RegExp(`xMin="([\\d.]+)"[^>]*>${word}<`).exec(text)[1]);
      assert.deepEqual([left('1\\.1\\.1\\.1\\.1\\.1'), left('1\\.1\\.1\\.1\\.1')].map(Math.round), [48, 48]);
    },
  },
];
