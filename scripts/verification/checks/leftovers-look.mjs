// Spacing, sizes and colors on the pages: the row of files below a result, hints, the fields of the Vault, and the
// color of new text in the Image Editor.
import assert from 'node:assert/strict';
import { openStudio } from '../studio.mjs';

const WIDE = { viewport: { width: 1280, height: 900 } }, PHONE = { viewport: { width: 390, height: 844 } };
const boxes = (page, selectors) => page.evaluate((all) => all.map((selector) => {
  const { left, top, right, bottom, width, height } = document.querySelector(selector).getBoundingClientRect();
  return { left, top, right, bottom, width, height };
}), selectors);
const near = (a, b, message, by = 1) => assert.ok(Math.abs(a - b) <= by, `${message}: ${a} instead of ${b}`);

async function resultRow({ open }) {
  for (const size of [WIDE, PHONE]) {
    // Another device on the local network has no "Save to file…", so this is the page over HTTPS or on localhost.
    const session = await open({ ...size, init: `window.showSaveFilePicker ||= () => {};` }), { page } = session;
    await session.runTool('csv-to-json', { input: 'id,name\n1,Ada' });
    const [link, save, text, log] = await boxes(page, ['#result .download-link', '#result [data-action="save-back"]', '#result .text-output', '.log-drawer summary']);
    near(save.left - link.right, 8, 'gap between the file and "Save to file…"');
    near(save.top, link.top, 'top of "Save to file…"');
    near(save.height, link.height, 'height of "Save to file…"');
    near(log.left, text.left, 'left side of the progress log');
    // A long file name needs the whole row, and the button goes below it.
    await page.locator('#result .download-link span').evaluate((node) => { node.textContent = 'a-very-long-file-name-'.repeat(8); });
    const [long, below, result] = await boxes(page, ['#result .download-link', '#result [data-action="save-back"]', '#result']);
    assert.ok(long.right <= result.right - 14, `The long name ends at ${long.right}, the result at ${result.right}`);
    near(below.top - long.bottom, 8, 'gap between the rows');
    near(below.left, long.left, 'left side of the second row');
  }
}

async function hints({ open }) {
  const session = await open(WIDE), wrong = [];
  for (const id of ['pdf-suite', 'video-suite', 'image-editor']) {
    const page = await session.openTool(id);
    await page.locator('.editor-menubar').first().waitFor();
    wrong.push(...await page.evaluate((id) => {
      const muted = Object.assign(document.createElement('p'), { className: 'muted' });
      document.querySelector('#tool-widget').append(muted);
      const { color } = getComputedStyle(muted);
      return [...document.querySelectorAll('.hint')].filter((node) => getComputedStyle(node).color !== color || getComputedStyle(node).fontSize !== '12px').map((node) => `${id}: ${node.textContent.slice(0, 40)}`);
    }, id));
  }
  assert.deepEqual(wrong, []);
}

async function vaultFields({ open }) {
  for (const [size, phone] of [[WIDE, false], [PHONE, true]]) {
    const session = await open(size), page = await session.openTool('vault-suite');
    const [master, backup, panel] = await boxes(page, ['[data-master]', '[data-import-backup]', '[data-locked-panel]']);
    for (const field of [master, backup]) near(field.width, phone ? panel.width : 260, 'width of a field of the locked Vault');
    await page.locator('[data-create-open]').click();
    await page.locator('[data-new-master]').fill('correct horse battery 9');
    await page.locator('[data-confirm-master]').fill('correct horse battery 9');
    await page.locator('[data-create]').click();
    await page.locator('[data-vault-layout]').waitFor();
    await page.locator('[data-add-entry]').click();
    const [search, password, made, signature] = await boxes(page, ['[data-entry-search]', '[data-f="password"]', '[data-gen-out]', '[data-sign-out]']);
    for (const [name, field] of Object.entries({ search, password, made, signature })) assert.ok(field.width >= 200, `The field ${name} is ${field.width} pixels wide`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
}

// Makes a picture that is light on the left and dark on the right, or one without a background.
const SIZE = [800, 400];
async function newPicture(studio, background = '#ffffff') {
  await studio.menu('File', 'create');
  await studio.fill('[data-create-w]', SIZE[0]);
  await studio.fill('[data-create-h]', SIZE[1]);
  await studio.at('[data-create-bg]').setChecked(Boolean(background));
  if (background) await studio.fill('[data-create-color]', background);
  await studio.click('[data-create-go]');
}
const color = (studio) => studio.at('[data-prop-text-color]').inputValue();
const addText = async (studio) => { await studio.click('[data-add-text]'); return color(studio); };
const placeText = async (studio, x, y = .5) => {
  await studio.click('[data-tool="text"]');
  await studio.at('[data-stage]').scrollIntoViewIfNeeded();
  const box = await studio.at('[data-stage]').boundingBox();
  await studio.page.mouse.click(box.x + box.width * x, box.y + box.height * y);
  return color(studio);
};

export const checks = [
  { tool: 'csv-to-json', name: 'Files and "Save to file…" stand in one row with a gap, and the progress log below the result', run: resultRow },
  { tool: 'pdf-suite', name: 'Hints are small and grey everywhere in a Studio', run: hints },
  { tool: 'vault-suite', name: 'Fields of the Vault are wide enough for a password and a file name', run: vaultFields },
  {
    tool: 'image-editor',
    name: 'New text is black on a light picture and white on a dark or transparent one',
    async run(context) {
      const studio = await openStudio(context, 'image-editor');
      const seen = {};
      for (const [name, background] of [['white', '#ffffff'], ['light', '#c8c8c8'], ['dark', '#303030'], ['transparent', null]]) {
        await newPicture(studio, background);
        seen[name] = await addText(studio);
      }
      assert.deepEqual(seen, { white: '#000000', light: '#000000', dark: '#ffffff', transparent: '#ffffff' });
      // A dark fill in the right half: the place of the text counts, not the whole picture.
      await newPicture(studio);
      await studio.click('[data-tool="bucket"]');
      await studio.fill('[data-fill-color]', '#102040');
      await studio.click('[data-tool="sel-rect"]');
      await studio.drag('[data-stage]', [.5, .02], [.99, .98]);
      await studio.click('[data-sel-fill]');
      assert.deepEqual([await placeText(studio, .8), await placeText(studio, .2)], ['#ffffff', '#000000']);
      await studio.leave();
    },
  },
  {
    tool: 'image-editor',
    name: 'New text keeps the color that was chosen for the Text tool, and stored text keeps its own',
    async run(context) {
      const studio = await openStudio(context, 'image-editor');
      await newPicture(studio);
      assert.equal(await addText(studio), '#000000');
      await studio.fill('[data-prop-text-color]', '#ffffff');
      await studio.reload();
      assert.equal(await color(studio), '#ffffff');
      await studio.click('[data-tool="text"]');
      // Whoever opens the colors and takes the white that is already there gets no other color.
      await studio.at('[data-text-color]').dispatchEvent('click');
      assert.equal(await addText(studio), '#ffffff');
      await studio.click('[data-tool="text"]');
      await studio.fill('[data-text-color]', '#fefefe');
      assert.deepEqual([await placeText(studio, .5, .3), await addText(studio)], ['#fefefe', '#fefefe']);
      await studio.leave();
    },
  },
];
