// Document Studio from beginning to end: numbers with a comma, line items, both watermarks, dialogs, the preview, saved
// documents with their images, and the size of images in the PDF.
import assert from 'node:assert/strict';
import { toolCommand } from '../fixtures.mjs';

const STATUS = '#tool-widget .document-studio > [role=status]';
const says = (page, pattern) => page.waitForFunction(([selector, source]) => new RegExp(source).test(document.querySelector(selector)?.textContent || ''), [STATUS, pattern.source])
  .catch(async () => assert.fail(`The status line says "${await page.textContent(STATUS)}" instead of ${pattern}`));
const menu = async (page, name, action) => {
  await page.click(`[data-menu="${name}"]`);
  await page.click(`[data-menu-action="${action}"]`);
};
// Like a person at a keyboard
const type = async (page, selector, text) => {
  await page.click(selector);
  await page.keyboard.press('Control+a');
  await page.keyboard.type(text);
};
const amounts = (page) => page.locator('[data-item-amount]').evaluateAll((nodes) => nodes.map((node) => node.firstChild.textContent.trim()));
const total = async (page) => /Total ([^ ]+)/.exec(await page.textContent('[data-totals]'))[1];
const fileCount = (page, part) => page.locator(`[data-${part}-image]`).evaluate((input) => input.files.length);
const inFront = (page, selector) => page.locator(selector).evaluate((node) => {
  const box = node.getBoundingClientRect(), hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return node === hit || node.contains(hit);
});
const linkBytes = async (link) => Buffer.from(await link.evaluate(async (node) => { const bytes = new Uint8Array(await (await fetch(node.href)).arrayBuffer()); let text = ''; for (let i = 0; i < bytes.length; i += 30000) text += String.fromCharCode(...bytes.subarray(i, i + 30000)); return btoa(text); }), 'base64');
async function makePdf(page) {
  await page.locator(STATUS).evaluate((node) => { node.textContent = ''; });
  await page.click('[data-generate]');
  await says(page, /^(Generated|Could not)/);
  assert.match(await page.textContent(STATUS), /^Generated/);
  return linkBytes(page.locator('[data-export-result] a'));
}
const words = (bytes, option = '-layout') => toolCommand('pdftotext', [option, '-', '-'], bytes).toString().replace(/\s+/g, ' ');
// The pictures of a PDF as [{ type, width, height, encoding, dpi }]. A mask is the transparency of the picture before it.
const picturesOf = (bytes) => toolCommand('pdfimages', ['-list', '-'], bytes).toString().trim().split('\n').slice(2).map((line) => line.trim().split(/\s+/))
  .map((cells) => ({ type: cells[2], width: Number(cells[3]), height: Number(cells[4]), encoding: cells[8], dpi: Math.max(Number(cells[12]), Number(cells[13])) }));
const file = (name, content, mimeType = 'image/png') => ({ name, mimeType, buffer: Buffer.from(content) });
const picture = (...options) => toolCommand('magick', options);
const logo = () => file('logo.png', picture('-size', '60x20', 'xc:#c02040', 'png:-'));
const openSpec = (page, value) => page.locator('[data-open-spec]').setInputFiles(file('spec.json', JSON.stringify(value), 'application/json'));
const SPEC = { template: 'invoice', items: [{ description: 'Desk', qty: '1', price: '25.00' }] };
// The dialog with the settings of each Studio
const DIALOGS = [['image-editor', 'export'], ['pdf-suite', 'doc-settings'], ['data-suite', 'doc-panel'], ['video-suite', 'exp-settings'], ['audio-suite', 'mix-settings'], ['text-suite', 'doc-panel'], ['vector-suite', 'exp-settings'], ['document-suite', 'doc-settings']];

const check = (name, run, options = {}) => ({ tool: 'document-suite', name, async run(context) { const session = await context.open({ plainHttp: true, ...options }); await run(await session.openTool('document-suite'), session); assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []); } });

export const checks = [
  check('a tax and a discount typed with a comma are read as decimals, and arrow keys keep the comma', async (page) => {
    await page.selectOption('[data-currency]', 'EUR');
    await type(page, '[data-tax]', '8,1');
    assert.deepEqual([await page.inputValue('[data-tax]'), await total(page)], ['8,1', '€27.03']);
    assert.match(words(await makePdf(page)), /Tax €2\.03 Total €27\.03/);
    await type(page, '[data-discount]', '2.5');
    assert.match(await page.innerText('[data-totals-panel]'), /Discount \(2\.5%\)\s+− €0\.63\s+Tax \(8\.1%\)\s+€1\.97\s+Total\s+€26\.34/);
    await page.focus('[data-tax]');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    assert.equal(await page.inputValue('[data-tax]'), '10,1');
    await page.keyboard.press('Control+z');
    assert.equal(await page.inputValue('[data-tax]'), '8,1');
    await type(page, '[data-tax]', '8,1x');
    assert.match(await page.innerText('[data-entry-problem~=tax]'), /^Tax: "8,1x" is not a number/);
    assert.match(await page.textContent('[data-totals]'), /tax not counted/);
    await page.click('[data-generate]');
    await says(page, /^Could not generate: Tax: "8,1x" is not a number of 0 or more\.$/);
  }),
  {
    tool: 'invoice-generator',
    name: 'the invoice tools read a tax, a rate and an amount that are typed with a comma',
    async run({ open }) {
      const session = await open();
      for (const [tool, typed, expected] of [
        ['invoice-generator', { tax: '8,1' }, '$27.03'], ['receipt-generator', { discount: '2,5' }, '$24.37'], ['recurring-invoice-pack', { amount: '10,50', count: '2' }, '$21.00'], ['invoice-hours', { hours: '7,5', rate: '80,20' }, '$601.50'], ['invoice-hours', { hours: '1,500', rate: '80' }, '$120,000.00'],
      ]) {
        const page = await session.openTool(tool);
        for (const [name, text] of Object.entries(typed)) await type(page, `#tool-form [name=${name}]`, text);
        await page.click('#run');
        await page.waitForFunction((text) => document.querySelector('#result')?.textContent.includes(text), expected).catch(async () => assert.fail(`${tool}: ${await page.innerText('#result')} instead of ${expected}`));
      }
    },
  },
  check('the amount of a row does not change when other rows are added or removed, and shows how it was read', async (page) => {
    await page.selectOption('[data-currency]', 'EUR');
    await type(page, '[data-item-price="0"]', '1.500');
    assert.deepEqual(await amounts(page), ['€1.50']);
    assert.equal(await page.innerText('[data-item-reading]'), '1 × €1.50');
    await page.click('[data-add-item]');
    await type(page, '[data-item-desc="1"]', 'Cable');
    await type(page, '[data-item-price="1"]', '7,25');
    assert.deepEqual(await amounts(page), ['€1.50', '€7.25']);
    assert.match(words(await makePdf(page)), /Total €8\.75/);
    // An arrow key leaves the way of reading as it is as well.
    await page.focus('[data-item-price="0"]');
    await page.keyboard.press('ArrowUp');
    assert.deepEqual([await page.inputValue('[data-item-price="0"]'), ...await amounts(page)], ['2.500', '€2.50', '€7.25']);
    await page.keyboard.press('Control+z');
    // Now 1.500 is typed next to 7,25, and stays 1500 without it.
    await type(page, '[data-item-price="0"]', '1.500');
    assert.deepEqual(await amounts(page), ['€1,500.00', '€7.25']);
    await page.click('[data-item-del="1"]');
    assert.deepEqual(await amounts(page), ['€1,500.00']);
    await page.click('[data-undo-btn]');
    assert.deepEqual(await amounts(page), ['€1,500.00', '€7.25']);
    await page.click('[data-item-del="1"]');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('localkit:autosave-document') || '{}').items?.length === 1);
    await page.reload();
    await says(page, /^Restored/);
    assert.deepEqual(await amounts(page), ['€1,500.00']);
  }),
  check('New document from the branding dialog opens in front of it, and Create shows the new document', async (page) => {
    await menu(page, 'Export', 'doc-settings');
    await page.click('[data-create-open]');
    assert.ok(await inFront(page, '[data-create-go]'));
    await page.keyboard.type('Second offer');
    assert.equal(await page.inputValue('[data-create-title]'), 'Second offer');
    await page.keyboard.press('Escape');
    assert.deepEqual([await page.isVisible('[data-create-dialog]'), await page.isVisible('.dock-dialog')], [false, true]);
    await page.click('[data-create-open]');
    assert.equal(await page.inputValue('[data-create-title]'), '', 'what was typed for a document that was not made');
    await page.click('[data-create-go]');
    await says(page, /^Created Invoice document\.$/);
    assert.equal(await page.locator('#tool-widget [role=dialog]:visible').count(), 0);
  }),
  check('a watermark image and a watermark text are both printed, apart from each other', async (page) => {
    const gray = file('mark.png', picture('-size', '900x900', 'xc:#7f877f', 'png:-'));
    await menu(page, 'Export', 'doc-settings');
    await page.fill('[data-watermark-text]', 'DRAFT');
    await page.fill('[data-watermark-opacity]', '100');
    await page.locator('[data-watermark-image]').setInputFiles(gray);
    await page.click('[data-dock-close]');
    const bytes = await makePdf(page);
    assert.match(words(bytes, '-raw'), /DRAFT/);
    assert.equal(picturesOf(bytes).filter(({ type }) => type === 'image').length, 1);
    // The text has the gray of the picture and full strength, so it can be read only where the picture is not.
    // At 40 dots per inch the picture ends 233 dots below the top, and the page number begins at 414.
    const shown = toolCommand('pdftoppm', ['-r', '40', '-png', '-singlefile', '-'], bytes);
    const area = toolCommand('magick', ['png:-', '-crop', '340x170+0+240', '+repage', '-fuzz', '5%', '-format', '%@', 'info:'], shown).toString();
    const [wide, high, , top] = area.split(/[x+]/).map(Number);
    assert.ok(wide > 60 && high > 40 && top > 2, area);
  }),
  {
    tool: 'invoice-generator',
    name: 'the invoice tool prints a watermark image and a watermark text as well',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('invoice-generator', { watermarkText: 'DRAFT', watermarkImage: logo() });
      assert.match(words(result.files[0].bytes, '-raw'), /DRAFT/);
      assert.equal(picturesOf(result.files[0].bytes).length, 1);
    },
  },
  check('answers to the buttons of the branding dialog appear in the dialog', async (page) => {
    await menu(page, 'Export', 'doc-settings');
    const shown = page.locator('.dock-dialog .dialog-status');
    await page.click('[data-save-spec]');
    await shown.filter({ hasText: 'Document saved in this browser profile.' }).waitFor();
    assert.ok(await inFront(page, '.dock-dialog .dialog-status'));
    await page.locator('[data-open-spec]').setInputFiles(file('empty.json', ' ', 'application/json'));
    await shown.filter({ hasText: /^Could not open empty\.json\..* Your document is unchanged\.$/ }).waitFor();
    await page.fill('[data-months]', '99');
    await page.click('[data-export-pack]');
    await shown.filter({ hasText: /^Pack failed: Months: "99"/ }).waitFor();
    assert.ok(await inFront(page, '.dock-dialog .dialog-status'));
    await page.keyboard.press('Escape');
    await menu(page, 'Export', 'doc-settings');
    assert.equal(await shown.textContent(), '', 'an old answer');
  }, { context: { viewport: { width: 390, height: 844 } } }),
  {
    tool: 'pdf-suite',
    name: 'the settings dialogs of the Studios show what the status line says',
    async run({ open }) {
      const session = await open(), missing = [];
      for (const [id, action] of DIALOGS) {
        const page = await session.openTool(id);
        const item = page.locator(`[data-menu-action="${action}"]`).first();
        await item.evaluate((node) => node.closest('.menu').querySelector('[data-menu]').click());
        await item.click();
        const dialog = page.locator('#tool-widget [role=dialog]:visible');
        await dialog.waitFor();
        await page.evaluate(() => { [...document.querySelectorAll('#tool-widget [role=status]')].find((node) => !node.closest('[role=dialog]')).textContent = 'An answer'; });
        await dialog.locator('.dialog-status', { hasText: 'An answer' }).waitFor({ timeout: 30000 }).catch(() => missing.push(id));
        if (!missing.includes(id) && !await dialog.locator('.dialog-status').evaluate((node) => { const box = node.getBoundingClientRect(); return document.elementFromPoint(box.left + 30, box.top + box.height / 2) === node; })) missing.push(id + ' covered');
      }
      assert.deepEqual(missing, []);
    },
  },
  check('the preview goes with its document: gone for another one, dimmed after a change, away after an error', async (page) => {
    const canvas = page.locator('[data-preview-canvas]'), info = page.locator('[data-preview-info]');
    const render = async (text) => { await page.click('[data-preview]'); await info.filter({ hasText: text }).waitFor(); };
    await render('Page 1 of 1');
    await page.fill('[data-doc-title]', 'Changed');
    assert.match(await info.textContent(), /^The document has changed since this preview\./);
    await page.fill('[data-doc-title]', '');
    assert.match(await info.textContent(), /^Page 1 of 1/);
    await menu(page, 'File', 'create');
    await page.click('[data-template-preset=packing-slip]');
    await page.click('[data-create-go]');
    assert.deepEqual([await canvas.isVisible(), /Page 1/.test(await info.textContent())], [false, false]);
    await render('Page 1 of 1');
    await openSpec(page, SPEC);
    await says(page, /^Spec loaded/);
    assert.equal(await canvas.isVisible(), false);
    await render('Page 1 of 1');
    await page.fill('[data-item-desc="0"]', '');
    await render('Preview failed: Item 1: enter a description.');
    assert.equal(await canvas.isVisible(), false);
    await says(page, /^Preview failed: Item 1/);
  }),
  check('Preview PDF page in the menu brings the preview into view on a phone', async (page) => {
    await menu(page, 'Export', 'preview');
    await page.waitForFunction(() => { const box = document.querySelector('[data-preview-canvas]').getBoundingClientRect(); return box.height > 0 && box.top > 0 && box.top < innerHeight / 2; });
  }, { context: { viewport: { width: 390, height: 844 } } }),
  ...[true, false].map((plainHttp) => check(`a document saved in the browser keeps its images${plainHttp ? ' over plain HTTP' : ''}, and no document gets those of another one`, async (page) => {
    await page.locator('[data-logo-image]').setInputFiles(logo());
    await page.locator('[data-watermark-image]').setInputFiles(file('mark.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="18" fill="#2040c0"/></svg>', 'image/svg+xml'));
    await page.fill('[data-doc-title]', 'With logo');
    await menu(page, 'File', 'save-spec');
    await says(page, /^Document saved in this browser profile\.$/);
    await openSpec(page, SPEC);
    await says(page, /^Spec loaded from spec\.json\. The logo and the watermark image of the document before do not belong to it\./);
    assert.deepEqual([await fileCount(page, 'logo'), await fileCount(page, 'watermark')], [0, 0]);
    await page.reload();
    await says(page, /^Restored/);
    await menu(page, 'File', 'load-spec');
    await says(page, /^Saved document loaded\.$/);
    assert.deepEqual([await page.inputValue('[data-doc-title]'), await fileCount(page, 'logo'), await fileCount(page, 'watermark')], ['With logo', 1, 1]);
    assert.ok(picturesOf(await makePdf(page)).filter(({ type }) => type === 'image').length === 2);
    // Version 1.1.0 saved no images.
    await page.evaluate((spec) => localStorage.setItem('localkit:document-studio-spec', JSON.stringify(spec)), { ...SPEC, docTitle: 'Old', tax: '19', discount: '' });
    await menu(page, 'File', 'load-spec');
    await says(page, /^Saved document loaded\. It was saved without its images\./);
    assert.deepEqual([await fileCount(page, 'logo'), await total(page)], [0, '$29.75']);
    await page.click('[data-undo-btn]');
    assert.equal(await fileCount(page, 'logo'), 1);
  }, { plainHttp })),
  check('a new document starts with the usual settings, or with the branding when that is chosen', async (page) => {
    const branding = async () => [await fileCount(page, 'logo'), ...await Promise.all(['header-text', 'footer-text', 'months', 'prefix', 'accent'].map((name) => page.inputValue(`[data-${name}]`)))];
    await page.locator('[data-logo-image]').setInputFiles(logo());
    await menu(page, 'Export', 'doc-settings');
    for (const [name, value] of [['header-text', 'Acme'], ['footer-text', 'Bank'], ['months', '3'], ['prefix', 'AC'], ['accent', '#102030']]) await page.fill(`[data-${name}]`, value);
    await page.click('[data-dock-close]');
    await menu(page, 'File', 'create');
    await page.locator('label.switch', { has: page.locator('[data-create-keep]') }).click();
    await page.click('[data-create-go]');
    assert.deepEqual(await branding(), [1, 'Acme', 'Bank', '3', 'AC', '#102030']);
    await menu(page, 'File', 'create');
    await page.click('[data-create-go]');
    assert.deepEqual(await branding(), [0, '', '', '6', 'INV', '#2f5d3a']);
    await page.click('[data-undo-btn]');
    assert.deepEqual(await branding(), [1, 'Acme', 'Bank', '3', 'AC', '#102030']);
  }),
  check('a spec with a day that does not exist is refused', async (page) => {
    const day = await page.inputValue('[data-date]');
    await openSpec(page, { ...SPEC, date: '2026-02-31' });
    await says(page, /^Could not open spec\.json\. Its date is "2026-02-31", but must be a date such as 2026-01-31\. Your document is unchanged\.$/);
    assert.equal(await page.inputValue('[data-date]'), day);
  }),
  check('a discount above 100 and a number of months outside 1 to 60 are refused by name, and one month is one document', async (page) => {
    await type(page, '[data-discount]', '150');
    await page.click('[data-generate]');
    await says(page, /^Could not generate: Discount: "150" is not a number from 0 to 100\.$/);
    assert.match(await page.textContent('[data-totals]'), /Total \$25\.00 · discount not counted/);
    await type(page, '[data-discount]', '0');
    for (const [months, answer] of [['99', /^Pack failed: Months: "99" is not a whole number from 1 to 60\.$/], ['', /^Pack failed: Months: enter a whole number/], ['1', /^Generated 1 monthly document packed as/]]) {
      await menu(page, 'Export', 'doc-settings');
      await page.fill('[data-months]', months);
      await page.click('[data-dock-close]');
      await menu(page, 'Export', 'pack');
      await says(page, answer);
    }
  }),
  check('an image that cannot be used is named when it is chosen, and the one before stays', async (page) => {
    const broken = file('broken.png', 'not a picture');
    await page.locator('[data-watermark-image]').setInputFiles(broken);
    await says(page, /^broken\.png cannot be the watermark image\. This PNG file could not be read\./);
    assert.deepEqual([await fileCount(page, 'watermark'), await page.isDisabled('[data-undo-btn]')], [0, true]);
    await page.locator('[data-logo-image]').setInputFiles(logo());
    await says(page, /^logo\.png is the logo\.$/);
    await page.locator('[data-logo-image]').setInputFiles(broken);
    await says(page, /^broken\.png cannot be the logo\..* The logo is still logo\.png\.$/);
    assert.equal(await page.locator('[data-logo-image]').evaluate((input) => input.files[0].name), 'logo.png');
    assert.equal(picturesOf(await makePdf(page)).length, 1);
  }),
  check('large images go into the PDF with at most 300 dots per inch, photos as JPEG and transparent ones with their transparency', async (page) => {
    const photo = picture('-seed', '1', '-size', '3000x2000', 'plasma:tomato-steelblue', '-quality', '92', 'jpg:-');
    await page.locator('[data-logo-image]').setInputFiles(file('photo.jpg', photo, 'image/jpeg'));
    await page.locator('[data-watermark-image]').setInputFiles(file('mark.png', picture('-size', '3000x1000', 'xc:none', '-fill', '#2040c0', '-draw', 'circle 1500,500 1500,20', 'png:-')));
    const bytes = await makePdf(page), found = picturesOf(bytes), [mark, mask, logoPicture] = found;
    assert.deepEqual([mark.type, mask.type, logoPicture.type, logoPicture.encoding], ['image', 'smask', 'image', 'jpeg'], JSON.stringify(found));
    for (const { dpi } of found) assert.ok(dpi <= 300 && dpi > 295, JSON.stringify(found));
    assert.ok(bytes.length < 200000 && photo.length > 500000, `${bytes.length} bytes for a photo of ${photo.length}`);
  }),
  check('a double click on Generate PDF makes one file', async (page) => {
    await page.evaluate(() => { window.made = 0; const make = URL.createObjectURL; URL.createObjectURL = (value) => { if (value.type === 'application/pdf') window.made++; return make.call(URL, value); }; });
    await page.dblclick('[data-generate]');
    await says(page, /^Generated/);
    await page.click('[data-add-item]');
    await page.click('[data-generate]');
    await says(page, /^Could not generate: Item 2/);
    assert.equal(await page.evaluate(() => window.made), 1);
  }),
];
