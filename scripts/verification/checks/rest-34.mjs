// Audio Studio: the name of a renamed track everywhere, and one track for a template that is chosen with two clicks.
import assert from 'node:assert/strict';

const status = (page) => page.locator('.audio-studio [role=status]').first().textContent();
const says = (page, text) => page.waitForFunction((text) => document.querySelector('.audio-studio [role=status]').textContent.startsWith(text), text);
const names = (page) => page.locator('[data-track-name]').evaluateAll((fields) => fields.map((field) => field.value));
// Chooses the generated tones in the dialog for a new project and presses the button as often as said, without a pause.
async function createTones(page, presses) {
  await page.locator('[data-create-open]').click();
  await page.locator('[data-create-name]').fill('Double');
  await page.locator('[data-create-template]').selectOption('tones');
  const { x, y, width, height } = await page.locator('[data-create-go]').boundingBox();
  for (let i = 0; i < presses; i++) await page.mouse.click(x + width / 2, y + height / 2);
  await page.locator('[data-create-dialog]').waitFor({ state: 'hidden' });
  await says(page, 'Created project "Double"');
}

export const checks = [
  {
    tool: 'audio-suite',
    name: 'a renamed track has its new name in the line about the selected track and in the description of its waveform',
    async run({ open }) {
      const page = await (await open({ plainHttp: true })).openTool('audio-suite');
      await createTones(page, 1);
      const shown = async () => [await page.locator('[data-track-info]').textContent(), await page.locator('canvas[data-wave="0"]').getAttribute('aria-label')].map((text) => text.replace(/ · trim .*|\. Drag .*/, ''));
      assert.deepEqual(await shown(), ['Test tones', 'Waveform for Test tones']);
      await page.locator('[data-track-name="0"]').fill('Renamed');
      await page.keyboard.press('Enter');
      await says(page, 'Track renamed to Renamed.');
      assert.deepEqual(await shown(), ['Renamed', 'Waveform for Renamed']);
      await page.locator('[data-undo-btn]').click();
      await says(page, 'Undo: Rename track');
      assert.deepEqual(await names(page), ['Test tones']);
      assert.deepEqual(await shown(), ['Test tones', 'Waveform for Test tones']);
    },
  },
  {
    tool: 'audio-suite',
    name: 'two clicks on Create project make one project with one track',
    async run({ open }) {
      const page = await (await open({
        plainHttp: true,
        // The sound of both clicks comes late, so the second click is always made while the first one is at work.
        init: () => {
          const { startRendering } = OfflineAudioContext.prototype;
          window.begun = window.made = 0;
          OfflineAudioContext.prototype.startRendering = async function () {
            window.begun++;
            const sound = await startRendering.call(this);
            await new Promise((resolve) => setTimeout(resolve, 1000));
            window.made++;
            return sound;
          };
        },
      })).openTool('audio-suite');
      await createTones(page, 2);
      // A second track would come with the sound of the second click, so every sound that was begun has to be there.
      await page.waitForFunction(() => window.made > 0 && window.made === window.begun);
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve)));
      assert.deepEqual(await names(page), ['Test tones']);
      assert.match(await page.locator('[data-project-info]').textContent(), /^Project "Double" · 1 track /);
      assert.match(await status(page), /^Created project "Double"\.$/);
    },
  },
];
