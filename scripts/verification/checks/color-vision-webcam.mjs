import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

// What Chromium shows for red, green, blue and an ochre with Emulation.setEmulatedVisionDeficiency
const colors = ['rgb(255,0,0)', 'rgb(0,255,0)', 'rgb(0,0,255)', 'rgb(200,150,40)'];
const seen = {
  Protanopia: [[109, 95, 0], [255, 229, 0], [0, 89, 255], [171, 151, 17]],
  Deuteranopia: [[163, 144, 0], [239, 214, 58], [0, 61, 251], [182, 163, 46]],
  Tritanopia: [[255, 0, 15], [0, 247, 217], [0, 107, 150], [218, 135, 129]],
};
// The four colors side by side, as a file
async function picture(page) {
  const base64 = await page.evaluate((colors) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 80, height: 20 }), ctx = canvas.getContext('2d');
    colors.forEach((color, i) => { ctx.fillStyle = color; ctx.fillRect(i * 20, 0, 20, 20); });
    return canvas.toDataURL().split(',')[1];
  }, colors);
  return { name: 'colors.png', mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') };
}
const compare = (got, name) => seen[name].forEach((color, i) => color.forEach((value, c) => assert.ok(Math.abs(got[i][c] - value) <= 2, `${name}, ${colors[i]} is shown as ${got[i]}, not ${color}`)));

export const checks = [
  {
    tool: 'colorblind-simulator',
    name: 'a picture is shown in the colors of the published model of color vision',
    async run({ open }) {
      const session = await open(), page = await session.openTool('colorblind-simulator');
      await page.setInputFiles('#tool-widget input[type=file]', await picture(page));
      await page.waitForFunction(() => document.querySelector('[data-simulated]').width === 80);
      for (const name of Object.keys(seen)) {
        await page.selectOption('[data-vision]', name);
        compare(await page.evaluate(() => [10, 30, 50, 70].map((x) => [...document.querySelector('[data-simulated]').getContext('2d').getImageData(x, 10, 1, 1).data])), name);
      }
    },
  },
  ...['color-blindness-simulator', 'image-color-blindness', 'image-filters'].map((tool) => ({
    tool,
    name: 'the saved picture has the colors of the published model of color vision',
    async run({ open }) {
      const session = await open(), page = await session.openTool(tool);
      const field = await page.locator('#tool-form input[type=file]').getAttribute('name'), file = await picture(page);
      for (const name of Object.keys(seen)) {
        const { files, error } = await session.runTool(tool, { [field]: file, filter: name });
        assert.equal(error, undefined);
        compare(await page.evaluate(async (base64) => {
          const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + base64)).blob()), canvas = Object.assign(document.createElement('canvas'), { width: 80, height: 20 }), ctx = canvas.getContext('2d');
          ctx.drawImage(image, 0, 0);
          return [10, 30, 50, 70].map((x) => [...ctx.getImageData(x, 10, 1, 1).data]);
        }, files[0].bytes.toString('base64')), name);
      }
    },
  })),
  {
    tool: 'webcam-recorder',
    name: 'a recording that is still running when another page is opened has a length too',
    async run({ open }) {
      const session = await open();
      await session.page.goto(session.origin + '/healthz');
      await session.page.evaluate(() => localStorage.setItem('localkit:preferences', JSON.stringify({ keepResults: false })));
      const page = await session.openTool('webcam-recorder');
      await page.click('[data-start]');
      await page.locator('#tool-widget [role=status]').filter({ hasText: /^Recording…$/ }).waitFor();
      // Some pictures have to be there, so that the length is not 0.
      const shown = await page.evaluate(() => document.querySelector('#tool-widget video').currentTime);
      await page.waitForFunction((from) => document.querySelector('#tool-widget video').currentTime > from + 1.5, shown);
      const download = page.waitForEvent('download');
      await page.evaluate(() => { location.hash = '#/tool/word-counter'; });
      const file = await (await download).path();
      const { duration } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', file])).format;
      assert.ok(Number(duration) > 0.5, `ffprobe says ${duration}`);
    },
  },
];
