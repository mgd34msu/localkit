// Spacing, sizes and colors on the pages: the row of files below a result, hints, the fields of the Vault, the controls
// of the Studios, and the color of new text in the Image Editor.
import assert from 'node:assert/strict';
import { openStudio } from '../studio.mjs';

const WIDE = { viewport: { width: 1280, height: 900 } }, TABLET = { viewport: { width: 768, height: 844 } }, PHONE = { viewport: { width: 390, height: 844 } };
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

// Lists color fields that show no color, controls closer than 8 pixels, and buttons that do not stand on the line of the
// field beside them. The parts of a tool palette, a row of tabs or a row of small signs belong together and may be closer.
// Between the inside of a column that scrolls and what lies outside, only the part that can be seen counts.
const faults = (page) => page.evaluate(() => {
  const root = document.querySelector('#tool-widget'), found = [];
  const seen = (node) => node.checkVisibility({ visibilityProperty: true }) && node.getBoundingClientRect().width > 0;
  const field = (node) => (node.matches('label') ? node.querySelector('input:not([type="checkbox"]), select, textarea') : null);
  const name = (node) => Object.keys((field(node) || node.querySelector('input') || node).dataset)[0] || node.textContent.trim();
  const area = [...root.querySelectorAll('.create-dialog, .create-backdrop')].find(seen) || root;
  const together = '.menu, .data-grid, .editor-toolbar, .create-tabs, .dock-foot, .track-btns, .item-btns, .text-format-bar, .sheet-tabs';
  const nodes = [...area.querySelectorAll('input, select, textarea, button, a.button')].filter((node) => seen(node) && !node.closest(together));
  const frameOf = (node) => { do node = node.parentElement; while (node && node !== root && getComputedStyle(node).overflow === 'visible'); return node; };
  // On a phone this bar stays above the text while it scrolls, and its lower edge parts the two.
  const barOf = (node) => { const bar = node.closest('.find-above'); return bar && getComputedStyle(bar).position === 'sticky' ? bar : null; };
  const inFrame = (node, { left, top, right, bottom }) => {
    for (let frame = frameOf(node); frame && frame !== root; frame = frameOf(frame)) {
      const edge = frame.getBoundingClientRect();
      [left, top, right, bottom] = [Math.max(left, edge.left), Math.max(top, edge.top), Math.min(right, edge.right), Math.min(bottom, edge.bottom)];
    }
    return right > left && bottom > top ? { left, top, right, bottom } : null;
  };
  const controls = [...new Set(nodes.map((node) => node.closest('label') || node))].map((node) => {
    const at = node.getBoundingClientRect();
    return { node, at, frame: frameOf(node), seen: inFrame(node, at), bar: barOf(node) };
  });
  for (const node of nodes) if (node.type === 'color') {
    const room = node.clientHeight - 2 * parseFloat(getComputedStyle(node).paddingTop);
    if (room < 16) found.push(`${name(node)} has ${room} pixels for its color`);
  }
  // In Firefox and WebKit, file fields and sliders are not as high as other fields. A button stands on the lower edge of its
  // row, so it is up to 4 pixels beside the middle of a field there.
  const most = /Chrome\//.test(navigator.userAgent) ? 1.5 : 4;
  const shared = (from, to, start, end) => Math.min(from[end], to[end]) - Math.max(from[start], to[start]) > 4;
  for (const a of controls) for (const b of controls) if (a !== b && a.bar === b.bar) {
    const [from, to] = a.frame === b.frame ? [a.at, b.at] : [a.seen, b.seen];
    if (!from || !to) continue;
    const beside = shared(from, to, 'top', 'bottom') && to.left - from.right, below = shared(from, to, 'left', 'right') && to.top - from.bottom;
    for (const gap of [beside, below]) if (gap !== false && gap > -1 && gap < 7.6) found.push(`${gap} pixels between ${name(a.node)} and ${name(b.node)}`);
    if (beside === false || !a.node.matches('.button') || a.node.parentElement !== b.node.parentElement || !field(b.node)) continue;
    const line = field(b.node).getBoundingClientRect(), off = (a.at.top + a.at.bottom - line.top - line.bottom) / 2;
    if (Math.abs(off) > most) found.push(`${name(a.node)} stands ${off} pixels below the line of ${name(b.node)}`);
  }
  return found;
});

async function vaultRows({ open }) {
  for (const size of [WIDE, TABLET, PHONE]) {
    const session = await open(size), page = await session.openTool('vault-suite');
    assert.deepEqual(await faults(page), []);
    await page.locator('[data-create-open]').click();
    await page.locator('[data-new-master]').fill('correct horse battery 9');
    await page.locator('[data-confirm-master]').fill('correct horse battery 9');
    await page.locator('[data-create]').click();
    await page.locator('[data-vault-layout]').waitFor();
    await page.locator('[data-add-entry]').click();
    const entry = ['title', 'password', 'url', 'category', 'totpSecret'].map((name) => `[data-f="${name}"]`);
    assert.deepEqual(await faults(page), []);
    // The second row begins at the left and ends at the right, without a password and with one.
    const card = '.vault-entry .widget-controls';
    const noHole = async () => {
      const [title, password, url, category, totp, row] = await boxes(page, [...entry, card]);
      near(url.left, title.left, 'left side of the URL');
      near(category.right, row.right, 'right side of the category');
      near(totp.width, row.width, 'width of the TOTP secret');
      return { password, url };
    };
    await noHole();
    await page.locator('[data-f="password"]').fill('abc123');
    await page.locator('[data-strength]', { hasText: 'Very weak' }).waitFor();
    const { password, url } = await noHole(), [strength] = await boxes(page, ['[data-strength]']);
    near(strength.left, password.left, 'left side of the strength');
    assert.ok(strength.top >= password.bottom && strength.bottom <= url.top, 'The strength does not stand between the password and the next row');
  }
}

// Clicks every tool of a Studio and opens its dialog for a new project.
async function everyTool(page, kind) {
  const wrong = new Set(), note = async () => (await faults(page)).forEach((fault) => wrong.add(fault));
  await note();
  const tools = kind ? await page.locator(`#tool-widget [data-${kind}]`).evaluateAll((all) => all.length) : 0;
  for (let i = 0; i < tools; i++) {
    await page.locator(`#tool-widget [data-${kind}]`).nth(i).evaluate((node) => node.click());
    await note();
  }
  if (await page.evaluate(() => { const item = document.querySelector('#tool-widget [data-menu-action="create"]'); item?.click(); return Boolean(item); })) await note();
  return [...wrong];
}

async function toolBar({ open }) {
  for (const size of [WIDE, TABLET, PHONE]) {
    const session = await open(size), page = await session.openTool('image-editor');
    await page.locator('.editor-menubar').waitFor();
    assert.deepEqual(await everyTool(page, 'tool'), []);
  }
}

async function otherStudios({ open }) {
  const wrong = {};
  for (const size of [WIDE, TABLET, PHONE]) {
    const session = await open(size);
    for (const [id, kind] of Object.entries({
      'pdf-suite': 'pdf-tool', 'video-suite': 'video-tool', 'audio-suite': 'audio-tool', 'data-suite': 'data-tool', 'text-suite': 'text-tool',
      'vector-suite': 'vector-tool', 'social-suite': 'social-tool', 'document-suite': null, whiteboard: null,
    })) {
      const page = await session.openTool(id);
      if (id !== 'whiteboard') await page.locator('.editor-menubar').first().waitFor();
      const list = await everyTool(page, kind);
      if (list.length) wrong[`${id}, ${size.viewport.width} pixels`] = list;
    }
    // An export puts its download link into the row of the menus.
    const page = await session.openTool('document-suite');
    await page.locator('.editor-menubar [data-generate]').click();
    await page.locator('.editor-menubar a.button').waitFor();
    const list = await faults(page);
    if (list.length) wrong[`document-suite after an export, ${size.viewport.width} pixels`] = list;
    await session.close();
  }
  assert.deepEqual(wrong, {});
}

async function fileFields({ open }) {
  const session = await open(WIDE);
  for (const [id, selector] of [['barcode-scanner', '[data-file]'], ['social-suite', '[data-subject]']]) {
    const page = await session.openTool(id);
    await page.locator(selector).first().waitFor();
    const [field] = await boxes(page, [selector]);
    near(field.width, 260, `width of the file field in ${id}`);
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
  { tool: 'vault-suite', name: 'Buttons of the Vault stand on the line of their field, and the strength below the password', run: vaultRows },
  { tool: 'image-editor', name: 'The bar above the picture shows the colors and keeps its controls apart', run: toolBar },
  { tool: 'pdf-suite', name: 'Colors, gaps and lines of the controls in the other Studios', run: otherStudios },
  { tool: 'social-suite', name: 'File fields have room for a file name', run: fileFields },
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
