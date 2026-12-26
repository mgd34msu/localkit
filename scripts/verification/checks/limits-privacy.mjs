// PII Scanner and Text Redactor in the page: the numbers that 1.2.0 left readable, and the choice that hides what the text does not explain.
import assert from 'node:assert/strict';

const check = (tool, name, run) => ({ tool, name, async run({ open }) { const session = await open({ plainHttp: true }); await run(session); assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []); } });
const input = 'Order 171 2431424 for 12 kg, 10115 Berlin';

export const checks = [
  check('pii-scanner', 'hides a local number behind the number of a table', async (session) => {
    const { text } = await session.runTool('pii-scanner', { input: 'Table 22 - 171 2431424', redact: true });
    assert.equal(text, 'Table 22 - [PHONE]');
  }),
  check('text-redactor', 'hides a group that looks like a German postcode, and with the choice every uncertain number', async (session) => {
    const { text } = await session.runTool('text-redactor', { input: 'Building 75 - 99198 03404 10115' });
    assert.equal(text, 'Building 75 - [phone]');
    const all = await session.runTool('text-redactor', { input, uncertain: true });
    assert.equal(all.text, 'Order [phone] for 12 kg, [number] Berlin');
    assert.equal(all.stats['Uncertain numbers'], '1');
  }),
  check('text-redactor', 'says how many uncertain numbers stay readable, and its button hides them', async (session) => {
    const { page } = session, input = 'Anna, 10115 Berlin, 2431424, anna@example.com, 030 1234567, 12.50 EUR';
    const left = await session.runTool('text-redactor', { input, names: 'Anna' });
    assert.equal(left.text, '[redacted], 10115 Berlin, 2431424, [email], [phone], 12.50 EUR');
    assert.equal(left.note, '2 numbers that could be phone numbers, cards, postcodes or IDs stay readable. Switch on “Hide uncertain numbers too” to hide them.');
    const button = page.locator('[data-action="take-offer"]');
    assert.equal(await button.innerText(), 'Hide the 2 uncertain numbers too');
    await button.click();
    await page.waitForFunction(() => document.querySelector('.result .text-output')?.textContent.includes('[number]'));
    assert.equal(await page.locator('.result .text-output').innerText(), '[redacted], [number] Berlin, [number], [email], [phone], 12.50 EUR');
    // Who keeps phone numbers readable needs no word about it, and neither does a text without such numbers.
    assert.equal((await session.runTool('text-redactor', { input, phones: false, uncertain: false })).note, undefined);
    assert.equal((await session.runTool('text-redactor', { input: 'Anna, 030 1234567, 12.50 EUR', phones: true })).note, undefined);
  }),
  check('pii-scanner', 'the button below the notes hides the uncertain numbers in one step and keeps the text', async (session) => {
    const { text } = await session.runTool('pii-scanner', { input, redact: true });
    assert.equal(text, input);
    const { page } = session, button = page.locator('[data-action="take-offer"]');
    assert.equal(await button.innerText(), 'Hide the 2 uncertain numbers too');
    await button.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.result .text-output')?.textContent.includes('[NUMBER]'));
    assert.equal(await page.locator('.result .text-output').innerText(), 'Order [NUMBER] for 12 kg, [NUMBER] Berlin');
    assert.equal(await page.locator('[name="input"]').inputValue(), input);
    assert.equal(await page.locator('[name="uncertain"]').isChecked(), true);
    assert.equal(await button.count(), 0);
    assert.equal(await page.evaluate(() => document.activeElement?.name), 'uncertain');
    assert.match(await page.locator('.result').innerText(), /2 uncertain numbers were hidden as \[NUMBER\]/);
  }),
];
