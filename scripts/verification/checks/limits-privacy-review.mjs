// The button of PII Scanner that hides the uncertain numbers too, on a result that was changed by hand and on one of an earlier text.
import assert from 'node:assert/strict';

const check = (tool, name, run, options) => ({ tool, name, async run({ open }) { const session = await open({ plainHttp: true, ...options }); await run(session); assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []); } });
const input = 'Order 171 2431424 for Ada Lovelace, 10115 Berlin', edited = 'Order 171 2431424 for [NAME], 10115 Berlin', offer = '[data-action="take-offer"]';
async function changeByHand(session) {
  await session.runTool('pii-scanner', { input, redact: true });
  const { page } = session, box = page.locator('.result .text-output');
  await box.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type(edited);
  await page.locator(offer).click();
  assert.equal(session.log.filter((line) => /^dialog confirm: .*Your changes to the result are replaced/.test(line)).length, 1);
  return { page, box };
}

export const checks = [
  check('pii-scanner', 'the button for uncertain numbers keeps changes made to the result by hand when the person says no', async (session) => {
    const { page, box } = await changeByHand(session);
    assert.equal(await box.innerText(), edited);
    assert.equal(await page.locator('[name="uncertain"]').isChecked(), false);
  }, { dialogs: 'dismiss' }),
  check('pii-scanner', 'the button for uncertain numbers runs the tool again when the person says yes', async (session) => {
    const { page, box } = await changeByHand(session);
    await page.waitForFunction(() => document.querySelector('.result .text-output')?.textContent.includes('[NUMBER]'));
    assert.equal(await box.innerText(), 'Order [NUMBER] for Ada Lovelace, [NUMBER] Berlin');
  }),
  check('pii-scanner', 'a result of an earlier text has no button that would show the result of another text', async (session) => {
    await session.runTool('pii-scanner', { input, redact: true });
    const { page } = session, shows = (word) => page.waitForFunction((word) => document.querySelector('.result .text-output')?.textContent.includes(word), word);
    await page.locator('[name="input"]').fill('Kim 80331 Munich');
    await page.locator('[name="input"]').evaluate((field) => field.form.requestSubmit());
    await shows('Kim');
    await page.locator('[data-run-history]').last().click();
    await shows('Ada');
    assert.equal(await page.locator(offer).count(), 0);
    assert.match(await page.locator('.result').innerText(), /This result is for earlier input\.[^]*Switch on “Hide uncertain numbers too” to hide them\./);
    await page.locator('[data-run-history]').first().click();
    await shows('Kim');
    assert.equal(await page.locator(offer).count(), 1);
    assert.deepEqual(session.log.filter((line) => line.startsWith('dialog')), []);
  }),
];
