// Social Studio and Content Calendar. The Vector Studio checks are here because both Studios had the same faults.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { boxOnScreen, until } from '../browser.mjs';

const SIZES = [[1080, 1080], [1080, 1920], [1600, 900], [1500, 500], [1200, 627], [1584, 396], [1280, 720], [2560, 1440], [1200, 630], [512, 512]];
const LONG = 'We are opening our new store in Berlin next Friday, come and say hello to the whole team';
const JAPANESE = '新しいお店が金曜日にベルリンで開店します。スタッフ一同、皆さまのご来店を心よりお待ちしております！';
// Writing and reading large PNG files takes most of the time, so most checks look at the canvas that is about to be saved.
const canvasOnly = { init: () => {
  HTMLAnchorElement.prototype.click = function () {};
  const save = HTMLCanvasElement.prototype.toBlob;
  HTMLCanvasElement.prototype.toBlob = function (...values) { window.saved = this; save.apply(Object.assign(document.createElement('canvas'), { width: 1, height: 1 }), values); };
} };
const quiet = { init: () => { HTMLAnchorElement.prototype.click = function () {}; } }; // The checks read the link of an export instead.

const act = (page, action) => page.locator(`[data-menu-action="${action}"]`).first().evaluate((node) => node.click());
const status = (page) => page.locator('#tool-widget [role=status]:not(.dialog-status)').textContent();
const set = (page, selector, value) => page.locator(selector).first().evaluate((node, value) => {
  node.focus();
  if (node.type === 'checkbox') node.checked = value; else node.value = value;
  for (const type of ['input', 'change']) node.dispatchEvent(new Event(type, { bubbles: true }));
}, value);
const box = (page, selector) => page.locator(selector).first().evaluate((node) => node.getBoundingClientRect().toJSON());
const undoReady = (page) => page.locator('[data-undo-btn]').isEnabled();
// White headlines without a frame around them on a black picture.
async function blackAndWhite(page) {
  await set(page, '[data-bg-mode]', 'solid');
  await set(page, '[data-bg-a]', '#000000');
}
// Exports the current size and reads the picture. `measure` is a function of the image data.
async function exported(page, measure) {
  await page.evaluate(() => document.querySelector('[data-export-link]').replaceChildren());
  await page.locator('[data-exp-current]').evaluate((node) => node.click());
  await page.waitForSelector('[data-export-link] a', { state: 'attached' });
  return page.evaluate(`(async () => {
    const picture = window.saved || await createImageBitmap(await (await fetch(document.querySelector('[data-export-link] a').href)).blob());
    const canvas = Object.assign(document.createElement('canvas'), { width: picture.width, height: picture.height });
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(picture, 0, 0);
    return (${measure})(ctx.getImageData(0, 0, canvas.width, canvas.height));
  })()`);
}
// The rectangle around everything bright, as parts of the picture, and the number of text lines in it.
const textPlace = ({ data, width, height }) => {
  let left = width, right = -1, top = height, bottom = -1, lines = 0, before = false;
  for (let y = 0; y < height; y++) {
    let bright = false;
    for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 1] > 150) { bright = true; left = Math.min(left, x); right = Math.max(right, x); }
    if (bright) { top = Math.min(top, y); bottom = y; if (!before) lines++; }
    before = bright;
  }
  return { left: left / width, right: (right + 1) / width, top: top / height, bottom: (bottom + 1) / height, lines };
};
const fits = (page) => page.evaluate(() => {
  const [frame, stage] = [document.querySelector('[data-stage-wrap]'), document.querySelector('[data-stage]')], [outer, inner] = [frame, stage].map((node) => node.getBoundingClientRect());
  return { inside: inner.left >= outer.left && inner.right <= outer.right && inner.top >= outer.top && inner.bottom <= outer.bottom && frame.scrollWidth <= frame.clientWidth && frame.scrollHeight <= frame.clientHeight, width: inner.width, height: inner.height, outer: [outer.width, outer.height] };
});
const social = (name, run, options) => ({ tool: 'social-suite', name, timeout: 150000, async run({ open, fixtures }) { const session = await open(options); await run(await session.openTool('social-suite'), session, fixtures); } });

export const checks = [
  social('LK-085 exported pictures have no guides and otherwise equal the preview', async (page) => {
    await set(page, '[data-bg-mode]', 'solid');
    await page.locator('[data-text-str]').fill('');
    const dashes = ({ data, width, height }) => { let other = 0; for (let i = 0; i < width * height; i++) if (Math.abs(data[i * 4] - 0x1d) + Math.abs(data[i * 4 + 1] - 0x4e) + Math.abs(data[i * 4 + 2] - 0xd8) > 6) other++; return other; };
    assert.equal(await page.locator('[data-guides]').isChecked(), true);
    assert.equal(await exported(page, dashes), 0);
    const preview = () => page.evaluate(`(() => { const stage = document.querySelector('[data-stage]'); return (${dashes})(stage.getContext('2d').getImageData(0, 0, stage.width, stage.height)); })()`);
    assert.ok(await preview() > 500, 'the preview shows the guides');
    await page.locator('[data-guides]').evaluate((node) => node.click());
    assert.equal(await preview(), 0);
    // The same picture at 100%, outside the frame of the selected headline.
    await page.locator('[data-text-str]').fill('Top line');
    await set(page, '[data-text-y]', '20');
    await act(page, 'add-text');
    await set(page, '[data-text-y="1"]', '90');
    await act(page, 'zoom-100');
    const difference = await exported(page, ({ data }) => document.querySelector('[data-stage]').getContext('2d').getImageData(0, 0, 1080, 600).data.reduce((most, value, i) => Math.max(most, Math.abs(value - data[i])), 0));
    assert.ok(difference <= 1, `differs by ${difference}`);
  }, quiet),
  social('LK-086 a caption and hashtags typed last survive a reload', async (page) => {
    await page.waitForTimeout(2000); // until the Studio has saved what it opened with
    await page.locator('[data-caption]').fill('My long caption');
    await page.locator('[data-hashtags]').fill('#one, #two');
    await page.waitForTimeout(2000);
    await page.reload();
    await page.waitForFunction(() => /^Restored/.test(document.querySelector('#tool-widget [role=status]')?.textContent));
    assert.deepEqual([await page.inputValue('[data-caption]'), await page.inputValue('[data-hashtags]')], ['My long caption', '#one, #two']);
  }),
  social('LK-401 every change of a control that keeps the focus is one undo step', async (page) => {
    const value = (selector) => page.inputValue(selector);
    await page.focus('[data-preset]');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
    const seen = [await value('[data-preset]')];
    for (let i = 0; i < 3; i++) { await page.click('[data-undo-btn]'); seen.push(await value('[data-preset]')); }
    assert.deepEqual(seen, ['3', '2', '1', '0']);
    assert.equal(await undoReady(page), false);
    // A new value after an undo is not replaced by an old one.
    await page.focus('[data-vignette]');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Control+z');
    assert.equal(await value('[data-vignette]'), '2');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    assert.equal(await value('[data-vignette]'), '3');
    await page.keyboard.press('Control+y');
    assert.equal(await value('[data-vignette]'), '4');
    // The sliders of a headline keep the focus through undo.
    await page.focus('[data-text-size]');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Control+z');
    assert.equal(await value('[data-text-size]'), '8');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await value('[data-text-size]'), '7');
    // Typing and a drag of a slider are one step each.
    await page.locator('[data-text-str]').click();
    await page.keyboard.type(' in May');
    await page.locator('[data-vignette]').scrollIntoViewIfNeeded();
    const slider = await box(page, '[data-vignette]');
    await page.mouse.move(slider.left + 20, slider.top + slider.height / 2);
    await page.mouse.down();
    await page.mouse.move(slider.left + 150, slider.top + slider.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.click('[data-undo-btn]');
    assert.equal(await value('[data-vignette]'), '4');
    await page.click('[data-undo-btn]');
    assert.equal(await value('[data-text-str]'), 'Big launch day');
  }),
  social('LK-431 choosing a headline is no undo step and keeps Redo, moving it is one', async (page) => {
    await act(page, 'add-text');
    await page.click('[data-undo-btn]');
    await page.locator('[data-stage]').scrollIntoViewIfNeeded();
    const stage = await box(page, '[data-stage]'), at = (x, y) => [stage.left + stage.width * x, stage.top + stage.height * y];
    await page.mouse.click(...at(0.5, 0.82));
    assert.deepEqual([await undoReady(page), await page.locator('[data-redo-btn]').isEnabled()], [false, true]);
    await page.mouse.move(...at(0.5, 0.82));
    await page.mouse.down();
    await page.mouse.move(...at(0.5, 0.3), { steps: 6 });
    await page.mouse.up();
    assert.ok(Math.abs(Number(await page.inputValue('[data-text-y]')) - 30) <= 2);
    await page.click('[data-undo-btn]');
    assert.deepEqual([await page.inputValue('[data-text-y]'), await undoReady(page)], ['82', false]);
  }),
  {
    tool: 'vector-suite',
    name: 'LK-401 four opacity steps in Vector Studio are four undo steps',
    timeout: 150000,
    async run({ open }) {
      const page = await (await open()).openTool('vector-suite');
      await page.click('[data-vector-tool="rect"]');
      const stage = await box(page, '[data-stage]');
      await page.mouse.move(stage.left + 50, stage.top + 50);
      await page.mouse.down();
      await page.mouse.move(stage.left + 200, stage.top + 150, { steps: 4 });
      await page.mouse.up();
      await page.focus('[data-pr-opacity]');
      for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
      const seen = [await page.inputValue('[data-pr-opacity]')];
      for (let i = 0; i < 4; i++) { await act(page, 'undo'); seen.push(await page.inputValue('[data-pr-opacity]')); }
      assert.deepEqual(seen, ['96', '97', '98', '99', '100']);
      await act(page, 'redo');
      assert.equal(await page.inputValue('[data-pr-opacity]'), '99');
    },
  },
  social('LK-402 LK-403 stripes reach every corner and the grid has the chosen color', async (page) => {
    await page.locator('[data-text-str]').fill('');
    await set(page, '[data-guides]', false);
    await set(page, '[data-bg-mode]', 'pattern');
    await set(page, '[data-bg-a]', '#ff0000');
    await set(page, '[data-bg-b]', '#ffffff');
    await set(page, '[data-pattern]', 'stripes');
    const corners = ({ data, width, height }) => [[0, 0], [width - 150, 0], [0, height - 150], [width - 150, height - 150], [(width >> 1) - 75, (height >> 1) - 75]].map(([left, top]) => {
      let count = 0;
      for (let y = top; y < top + 150; y++) for (let x = left; x < left + 150; x++) if (data[(y * width + x) * 4 + 1] < 200) count++;
      return count / 22500;
    });
    for (const [i, size] of SIZES.entries()) {
      await set(page, '[data-preset]', String(i));
      const found = await exported(page, corners);
      assert.ok(found.every((part) => part > 0.1 && part < 0.6), `${size}: ${found.map((part) => part.toFixed(2))}`);
    }
    await set(page, '[data-pattern]', 'grid');
    const colors = await exported(page, ({ data }) => { let red = 0, grey = 0; for (let i = 0; i < data.length; i += 4) if (data[i + 1] < 230) data[i] > 240 ? red++ : grey++; return [red, grey]; });
    assert.ok(colors[0] > 5000 && colors[1] === 0, `red and grey pixels: ${colors}`);
  }, canvasOnly),
  ...[['LK-404 the left and right alignment show the whole headline', [['left', 'Our big launch day is here'], ['right', 'Our big launch day is here']]], ['LK-405 long headlines wrap', [['center', LONG], ['center', JAPANESE]]]].map(([name, cases]) => social(`${name}, inside the safe area at every size`, async (page) => {
    await blackAndWhite(page);
    await set(page, '[data-guides]', false);
    for (const [align, text] of cases) {
      await page.locator('[data-text-str]').fill(text);
      await page.click(`[data-text-align="${align}"]`);
      for (const [i, size] of SIZES.entries()) {
        await set(page, '[data-preset]', String(i));
        const at = await exported(page, textPlace), about = `${align} ${size}: ${JSON.stringify(at)}`;
        assert.ok(at.left >= 0.045 && at.right <= 0.955 && at.top >= 0.045 && at.bottom <= 0.955, about);
        if (align === 'left') assert.ok(at.left < 0.07, about);
        if (align === 'right') assert.ok(at.right > 0.93, about);
        if (align === 'center') assert.ok(Math.abs(at.left + at.right - 1) < 0.06, about);
        if (size[0] === size[1] && align === 'center') assert.ok(at.lines >= 3, about);
      }
      await set(page, '[data-preset]', '0');
    }
  }, canvasOnly)),
  social('LK-405 letters are not squeezed, and dragging a wrapped headline has no dead stretch', async (page) => {
    await blackAndWhite(page);
    await set(page, '[data-guides]', false);
    const letter = async (text) => { await page.locator('[data-text-str]').fill(text); return exported(page, textPlace); };
    // One line of ten H is as wide in a long headline as alone.
    const alone = await letter('HHHHHHHHHH'), many = await letter(Array(8).fill('HHHHHHHHHH').join(' '));
    assert.ok(Math.abs(alone.right - alone.left - (many.right - many.left)) < 0.01, `${JSON.stringify(alone)} ${JSON.stringify(many)}`);
    assert.equal(many.lines, 8);
    // Down past the edge and back up: the headline follows at once.
    await page.locator('[data-text-str]').fill('Two lines of text that are long');
    await boxOnScreen(page, page.locator('[data-stage]'));
    const stage = await box(page, '[data-stage]'), at = (y) => [stage.left + stage.width / 2, stage.top + stage.height * y];
    const edge = Number(await page.inputValue('[data-text-y]')) / 100;
    await page.mouse.move(...at(edge));
    await page.mouse.down();
    await page.mouse.move(...at(edge + 0.15), { steps: 5 });
    await page.mouse.up();
    const low = Number(await page.inputValue('[data-text-y]')) / 100;
    assert.ok(low < 0.93, `stops at ${low}`);
    await page.mouse.move(...at(low));
    await page.mouse.down();
    await page.mouse.move(...at(low - 0.1), { steps: 5 });
    await page.mouse.up();
    assert.ok(Math.abs(Number(await page.inputValue('[data-text-y]')) / 100 - (low - 0.1)) <= 0.015);
  }, canvasOnly),
  social('LK-406 Fit shows the whole design at every size, also after the window has changed', async (page) => {
    for (const [i, size] of SIZES.entries()) {
      await set(page, '[data-preset]', String(i));
      const now = await fits(page);
      assert.ok(now.inside, `${size}: ${JSON.stringify(now)}`);
      assert.ok(size[0] === 512 || Math.min(now.outer[0] - now.width, now.outer[1] - now.height) < 26, `${size} fills the box: ${JSON.stringify(now)}`);
      assert.ok(Math.abs(now.width / now.height - size[0] / size[1]) < 0.02, `${size}: ${JSON.stringify(now)}`);
    }
    await set(page, '[data-preset]', '1');
    const heights = [];
    for (const view of [{ width: 1280, height: 500 }, { width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1920, height: 1080 }]) {
      await page.setViewportSize(view);
      await page.waitForTimeout(250);
      const now = await fits(page);
      assert.ok(now.inside, `${JSON.stringify(view)}: ${JSON.stringify(now)}`);
      heights.push(now.height);
    }
    assert.ok(heights[3] > heights[0] + 200, heights.join());
  }),
  {
    tool: 'vector-suite',
    name: 'LK-406 LK-803 Fit shows whole portrait artboards in Vector Studio, and names keep every letter',
    timeout: 150000,
    async run({ open }) {
      const page = await (await open()).openTool('vector-suite');
      for (const [width, height, name, file] of [[1080, 1920, 'Größe Eröffnung', 'größe-eröffnung'], [794, 1123, '新商品', '新商品'], [3000, 300, 'Plain name 2', 'plain-name-2'], [800, 600, '!!', 'vector-artwork']]) {
        await page.locator('[data-create-open]').first().evaluate((node) => node.click());
        for (const [field, value] of [['w', width], ['h', height], ['name', name]]) await page.fill(`[data-create-${field}]`, String(value));
        await page.click('[data-create-go]');
        const now = await fits(page);
        assert.ok(now.inside && Math.abs(now.width / now.height - width / height) < width / height * 0.02, `${width} × ${height}: ${JSON.stringify(now)}`);
        assert.equal(await page.inputValue('[data-export-name]'), file);
      }
      const before = await fits(page);
      await page.setViewportSize({ width: 1280, height: 500 });
      await until(() => fits(page), (small) => small.inside && small.height < before.height - 50, 'the drawing fits into the smaller window');
      await page.setViewportSize({ width: 1280, height: 800 });
      await until(() => fits(page), (now) => now.height === before.height, 'the drawing is as large as before');
    },
  },
  social('LK-407 the caption line counts what is copied, with the limits of Social Character Counter', async (page, session) => {
    for (const [caption, hashtags, tags, copied] of [['hello', '', '0 hashtags', 'hello'], ['', '#one, #two, #three', '3 hashtags', '#one #two #three'], ['hello', '#one #two three', '3 hashtags', 'hello\n\n#one #two #three'], ['新しい😀 https://example.org/' + 'a'.repeat(300), '＃新商品、#x', '2 hashtags', null]]) {
      await session.openTool('social-suite');
      await page.locator('[data-caption]').fill(caption);
      await page.locator('[data-hashtags]').fill(hashtags);
      const line = await page.locator('[data-caption-counts]').textContent();
      assert.ok(line.includes(tags), line);
      await page.locator('[data-copy-caption]').evaluate((node) => node.click());
      await page.waitForFunction(() => /^Caption copied/.test(document.querySelector('#tool-widget [role=status]').textContent));
      const text = await page.evaluate(() => window.copied);
      if (copied) assert.equal(text, copied);
      const { table } = await session.runTool('social-character-counter', { input: text });
      for (const name of ['X post', 'Instagram caption', 'LinkedIn post', 'TikTok caption', 'YouTube description']) {
        const [, limit, left] = table.find((row) => row[0] === name);
        assert.ok(line.includes(`${name}: ${limit - left} of ${limit}`), `${name} ${limit - left} of ${limit} is not in "${line}"`);
      }
    }
    await session.openTool('social-suite');
    await page.locator('[data-hashtags]').fill('');
    await page.locator('[data-caption]').fill('a'.repeat(1000));
    assert.match(await page.locator('[data-caption-counts]').textContent(), /X post: 1000 of 280, 720 too many/);
  }, { init: () => { navigator.clipboard.writeText = async (text) => { window.copied = text; }; } }),
  social('LK-803 LK-804 exports are named after the design or the picture that is shown', async (page, session, fixtures) => {
    const folder = await fixtures(), name = () => page.locator('[data-export-name]').textContent();
    const load = async (file) => { await page.locator('[data-subject]').setInputFiles(join(folder, file)); await page.waitForFunction((file) => document.querySelector('#tool-widget [role=status]').textContent.startsWith('Subject loaded: ' + file), file); };
    await load('chart.png');
    await load('green.png');
    const seen = [];
    for (const action of ['undo', 'undo', 'redo', 'redo']) { await act(page, action); seen.push([(await name()).slice(14), /chart\.png|green\.png/.exec(await page.locator('[data-design-summary]').textContent())?.[0]]); }
    assert.deepEqual(seen, [['chart-instagram-post.png', 'chart.png'], ['social-design-instagram-post.png', undefined], ['chart-instagram-post.png', 'chart.png'], ['green-instagram-post.png', 'green.png']]);
    for (const [title, file] of [['Größe Eröffnung', 'größe-eröffnung'], ['新商品', '新商品'], ['été', 'été'], ['Plain name 2', 'plain-name-2'], ['!!', 'green']]) {
      await page.locator('[data-create-open]').first().evaluate((node) => node.click());
      await page.fill('[data-create-name]', title);
      await page.click('[data-create-go]');
      assert.equal(await name(), `Current file: ${file}-instagram-post.png`);
    }
  }),
  social('LK-805 the frame surrounds the selected headline', async (page) => {
    await blackAndWhite(page);
    await set(page, '[data-guides]', false);
    for (const text of ['Hi', 'Big launch day', 'Our big launch day is here', LONG]) {
      await page.locator('[data-text-str]').fill(text);
      const [frame, letters] = await page.evaluate(() => {
        const stage = document.querySelector('[data-stage]'), { data, width, height } = stage.getContext('2d').getImageData(0, 0, stage.width, stage.height);
        const around = (test) => { let [left, top, right, bottom] = [width, height, -1, -1]; for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const i = (y * width + x) * 4; if (test(data[i], data[i + 1], data[i + 2])) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); } } return { left, top, right, bottom }; };
        return [around((r, g, b) => r > 200 && b < 80), around((r, g, b) => r > 200 && b > 200)];
      });
      const gaps = [letters.left - frame.left, frame.right - letters.right, letters.top - frame.top, frame.bottom - letters.bottom];
      assert.ok(gaps.every((gap) => gap > 2 && gap < 24), `${text}: ${gaps}`);
    }
  }),
  social('LK-806 the zoom label and slider show the real scale', async (page) => {
    const zoom = () => page.evaluate(() => ({ label: document.querySelector('[data-zoom-pct]').textContent, slider: document.querySelector('[data-zoom-slider]').value, width: document.querySelector('[data-stage]').getBoundingClientRect().width }));
    for (const [i, [width]] of SIZES.entries()) {
      await act(page, 'preset:' + i);
      await act(page, 'zoom-100');
      assert.deepEqual(await zoom(), { label: '100%', slider: '100', width }, String(width));
      await set(page, '[data-zoom-slider]', '50');
      assert.deepEqual(await zoom(), { label: '50%', slider: '50', width: width / 2 }, String(width));
      await set(page, '[data-zoom-slider]', '300');
      assert.deepEqual(await zoom(), { label: '300%', slider: '300', width: width * 3 }, String(width));
      await act(page, 'zoom-fit');
      const fit = await zoom();
      assert.equal(fit.label, 'Fit');
      assert.ok(Math.abs(fit.width / width * 100 - Number(fit.slider)) < 1, JSON.stringify(fit));
    }
  }),
  social('LK-807 Ctrl, Cmd or Alt with a letter leaves the tool alone', async (page) => {
    const tool = () => page.locator('[data-social-tool][aria-pressed=true]').getAttribute('data-social-tool');
    for (const keys of ['Control+v', 'Meta+v', 'Alt+h', 'Control+h']) {
      await page.click('[data-social-tool="text"]');
      await page.keyboard.press(keys);
      assert.equal(await tool(), 'text', keys);
    }
    await page.keyboard.press('v');
    assert.equal(await tool(), 'select');
  }),
  social('the menu bar and its export button scroll below the header of the page, and its menus stay above the tools', async (page) => {
    const top = await page.locator('[data-export-current]').evaluate((node) => { scrollTo(0, 0); const box = node.getBoundingClientRect(); scrollTo(0, box.top - 20); const now = node.getBoundingClientRect(); return [now.left + 30, now.top + 10]; });
    const at = (x, y) => page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('.topbar, .menu-list, [data-export-current], .social-studio')?.className, [x, y]);
    assert.match(await at(...top), /topbar/);
    await page.evaluate(() => scrollTo(0, 0));
    await page.click('[data-menu="Design"]');
    const list = await page.locator('.menu-list:visible').boundingBox();
    for (const part of [0.1, 0.5, 0.95]) assert.match(await at(list.x + 40, list.y + list.height * part), /menu-list/);
  }, { viewport: { width: 390, height: 844 } }),
  social('of several files dropped on the design the first picture is taken, and the message says that it is the only one', async (page) => {
    const drop = (...names) => page.evaluate((names) => {
      const dataTransfer = new DataTransfer(), dot = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='), (char) => char.charCodeAt(0));
      for (const name of names) dataTransfer.items.add(new File([/bad|txt/.test(name) ? 'text' : dot], name, { type: /txt/.test(name) ? 'text/plain' : 'image/png' }));
      document.querySelector('[data-stage]').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    }, names);
    const says = (words) => page.waitForFunction((words) => document.querySelector('#tool-widget [role=status]:not(.dialog-status)').textContent.includes(words), words, { timeout: 30000 }).catch(async () => assert.fail(`"${await status(page)}" instead of "${words}"`));
    await drop('notes.txt', 'one.png', 'two.png');
    await says('Subject loaded: one.png (1×1). Only one.png was taken, because a design has one subject.');
    await drop('two.png');
    await says('Subject loaded: two.png (1×1).');
    assert.doesNotMatch(await status(page), /Only/);
    await drop('bad.png', 'one.png');
    await page.waitForFunction(() => !/^Opening|two\.png/.test(document.querySelector('#tool-widget [role=status]:not(.dialog-status)').textContent));
    assert.match(await status(page), /could not be read\..* Only bad\.png was taken, because a design has one subject\.$/);
  }),
  {
    tool: 'content-calendar',
    name: 'LK-653 lines that are left out are named, and ideas keep their "|"',
    async run({ open }) {
      const { table, content, files } = await (await open()).runTool('content-calendar', { input: '2026-01-05 | Instagram | ok\n2026-01-06 | X | A | B\n2026/01/07 | X | idea\n2026-02-31 | X | impossible\nnonsense' });
      assert.deepEqual(table, [['2026-01-05', 'Instagram', 'ok'], ['2026-01-06', 'X', 'A | B'], ['2026-01-07', 'X', 'idea']]);
      for (const part of ['Line 4: 2026-02-31 | X | impossible', 'Line 5: nonsense']) assert.ok(content.includes(part), content);
      assert.doesNotMatch(files[0].bytes.toString(), /20260231/);
    },
  },
];
