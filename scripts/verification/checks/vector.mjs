// Vector Studio without a pointer and by touch: shapes and text are added and moved with the keyboard, every element has
// fields for its place, and anchors can be added and deleted with buttons.
import assert from 'node:assert/strict';
import { near } from '../compare.mjs';

const phone = { context: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, plainHttp: true };
async function studio(open, options) {
  const session = await open(options), page = await session.openTool('vector-suite');
  page.setDefaultTimeout(30000);
  const s = {
    session, page,
    said: () => page.locator('.vector-studio [role=status]').first().textContent(),
    rows: () => page.locator('[data-el-row]').count(),
    async keys(...keys) { for (const key of keys) await page.keyboard.press(key); },
    // The tool is chosen with its button in the toolbar, and Tab goes on from there to the artboard.
    async pick(tool) {
      await page.locator(`[data-vector-tool="${tool}"]`).focus();
      await s.keys('Enter');
      for (let i = 0; i < 12 && !(await s.onStage()); i++) await s.keys('Tab');
      assert.ok(await s.onStage(), 'Tab reaches the artboard');
    },
    onStage: () => page.evaluate(() => document.activeElement === document.querySelector('[data-stage]')),
    async file(inner, box = '800 600') {
      await page.locator('[data-open]').setInputFiles({ name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box}">${inner}</svg>`) });
      await page.waitForFunction(() => /^Imported/.test(document.querySelector('.vector-studio [role=status]').textContent));
    },
    // The elements of the exported SVG: their attributes, with $box the box that the browser gives them, and with $at where they are with their transforms
    async svg() {
      await page.evaluate(() => { document.querySelector('[data-export-link]').innerHTML = ''; document.querySelector('[data-export-svg]').click(); });
      await page.waitForSelector('[data-export-link] a', { state: 'attached' });
      return page.evaluate(async () => {
        const holder = document.createElement('div');
        holder.innerHTML = await (await fetch(document.querySelector('[data-export-link] a').href)).text();
        document.body.append(holder);
        const list = [...holder.firstElementChild.children].map(node => {
          const { x, y, width, height } = node.getBBox(), [on, root] = [node, holder.firstElementChild].map(part => part.getBoundingClientRect());
          return { ...Object.fromEntries([...node.attributes].map(({ name, value }) => [name, value])), $name: node.localName, $text: node.textContent, $box: [x, y, width, height], $at: [on.x - root.x, on.y - root.y] };
        });
        holder.remove();
        return list;
      });
    },
    field: key => page.locator(`[data-pr-${key}]`),
    async type(selector, value) { await page.locator(selector).fill(String(value)); await page.locator(selector).blur(); },
    undo: () => page.evaluate(() => document.querySelector('[data-menu-action=undo]').click()),
  };
  return s;
}
const vector = (name, run, options) => ({
  tool: 'vector-suite', name,
  async run({ open }) {
    const s = await studio(open, options);
    await run(s);
    assert.deepEqual(s.session.log.filter(line => /pageerror/.test(line)), []);
  },
});
const isBox = (seen, wanted, by, what) => wanted.forEach((value, i) => near(seen[i], value, by, `${what}, ${['x', 'y', 'width', 'height'][i]} of ${seen}`));
const pointsOf = path => path.d.match(/[MLC][^MLCZ]*/g).map(part => part.match(/-?[\d.]+/g).map(Number).slice(-2));
export const checks = [
  ...[{}, phone].map(options => vector(`Enter in the artboard draws in the middle, and the arrow keys move it${options === phone ? ', also on a phone' : ''}`, async s => {
    for (const [i, [tool, name]] of Object.entries([['rect', 'rect'], ['ellipse', 'ellipse'], ['line', 'line'], ['polygon', 'polygon'], ['pen', 'path'], ['text', 'text']])) {
      await s.pick(tool);
      await s.keys('Enter');
      assert.equal(await s.rows(), Number(i) + 1, tool);
      const said = await s.said(), made = (await s.svg()).at(-1);
      assert.equal(made.$name, name);
      assert.match(said, /^Added .+ in the middle, at \d+,\d+\. The arrow keys move it/);
      // Each one goes a little further than the last, when that has the same place. The line of text is looked at below.
      if (tool !== 'text') isBox([made.$box[0] + made.$box[2] / 2, made.$box[1] + made.$box[3] / 2], [400, 300], tool === 'polygon' ? 10 : 26, `middle of ${tool}`);
      if (tool === 'rect') isBox(made.$box, [300, 225, 200, 150], 1, tool);
      await s.keys('ArrowRight', 'ArrowRight', 'ArrowUp', 'Shift+ArrowDown');
      const moved = (await s.svg()).at(-1);
      isBox(moved.$box, [made.$box[0] + 2, made.$box[1] + 9, made.$box[2], made.$box[3]], .01, `${tool} moved`);
      assert.match(await s.said(), /exported/);
      await s.keys('ArrowLeft');
      assert.match(await s.said(), new RegExp(`moved, at ${Math.round(await s.field('x').inputValue())},`));
      await s.keys('ArrowRight');
      assert.deepEqual((await s.svg()).at(-1).$box, moved.$box);
      assert.ok(await s.onStage());
    }
    // Adding is one step, and so is every press.
    const steps = [];
    for (let i = 0; i < 7; i++) { await s.undo(); steps.push(await s.said()); }
    assert.deepEqual(steps, [...Array(6).fill('Undo: Move element'), 'Undo: Add text']);
    assert.equal(await s.rows(), 5);
  }, options)),
  vector('a key that is held down is one step, Enter adds once, and shapes in a row do not cover each other', async s => {
    await s.pick('rect');
    await s.page.keyboard.down('Enter');
    await s.page.keyboard.down('Enter');
    await s.page.keyboard.up('Enter');
    assert.equal(await s.rows(), 1);
    for (let i = 0; i < 5; i++) await s.page.keyboard.down('ArrowRight');
    await s.page.keyboard.up('ArrowRight');
    assert.equal(await s.field('x').inputValue(), '305');
    await s.undo();
    assert.equal(await s.field('x').inputValue(), '300');
    await s.pick('rect');
    await s.keys('Enter', 'Enter');
    const places = (await s.svg()).map(({ x, y }) => `${x},${y}`);
    assert.equal(new Set(places).size, 3, places.join(' '));
  }),
  vector('Add to artboard and the Element menu draw in the middle of what can be seen', async s => {
    await s.keys('t');
    await s.page.locator('[data-text-value]').fill('Hello');
    await s.keys('Enter');
    assert.equal(await s.rows(), 1);
    const [text] = await s.svg();
    assert.equal(text.$text, 'Hello');
    isBox([text.$box[0] + text.$box[2] / 2, text.$box[1] + text.$box[3] / 2], [400, 300], 12, 'middle of the text');
    await s.keys('r');
    await s.page.locator('[data-add]').focus();
    await s.keys('Enter');
    assert.equal(await s.rows(), 2);
    assert.ok(await s.onStage());
    await s.keys('ArrowRight');
    isBox((await s.svg())[1].$box, [301, 225, 200, 150], 1, 'rectangle');
    // Zoomed in and scrolled to the lower right corner
    await s.page.evaluate(() => {
      const slider = document.querySelector('[data-zoom-slider]'), wrap = document.querySelector('[data-stage-wrap]');
      slider.value = 400;
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      wrap.scrollTo(1e6, 1e6);
    });
    await s.page.locator('[data-menu=Element]').click();
    await s.page.locator('[data-menu-action=add]').click();
    const seen = await s.page.evaluate(() => {
      const [stage, wrap] = ['[data-stage]', '[data-stage-wrap]'].map(name => document.querySelector(name).getBoundingClientRect()), unit = 800 / stage.width;
      return { x: 800 - (Math.min(stage.right, wrap.right) - Math.max(stage.left, wrap.left)) * unit / 2, y: 600 - (Math.min(stage.bottom, wrap.bottom) - Math.max(stage.top, wrap.top)) * unit / 2 };
    }), { $box: [x, y, w, h] } = (await s.svg())[2];
    assert.ok(w < 200 && x > 400, `it is as small as what can be seen: ${[x, y, w, h]}`);
    isBox([x + w / 2, y + h / 2], [seen.x, seen.y], 8, 'middle of the second rectangle');
    // Without a selection, and with the Hand tool, the arrow keys scroll the artboard.
    await s.keys('Delete', 'h');
    const from = await s.page.evaluate(() => document.querySelector('[data-stage-wrap]').scrollTop);
    await s.keys('ArrowUp');
    await s.page.waitForFunction(from => document.querySelector('[data-stage-wrap]').scrollTop < from, from);
  }),
  vector('every element has fields for its place, and what has corners also for its size', async s => {
    await s.file('<text x="100" y="200" font-size="40">Sign</text><text x="400" y="200" font-size="40" text-anchor="middle">Middle</text><path d="M100 100C100 0 200 0 200 100L150 200Z"/><polygon points="50,50 150,50 100,150"/><g opacity=".5" transform="rotate(30)"><rect x="300" y="50" width="80" height="50"/><rect x="340" y="60" width="80" height="50" fill="red"/></g><path d="M50 50L50 150" stroke="#000"/>');
    for (let i = 0; i < await s.rows(); i++) {
      await s.page.locator('[data-el-select]').nth(i).click();
      const [name, before] = [await s.page.locator('[data-el-select]').nth(i).textContent(), await s.svg()], at = before.length - 1 - i;
      const [x, y] = [Number(await s.field('x').inputValue()), Number(await s.field('y').inputValue())];
      await s.type('[data-pr-x]', x + 30);
      await s.type('[data-pr-y]', y - 20);
      const after = await s.svg(), [a, b] = [before[at], after[at]];
      const shift = [0, 1].map(k => b.$at[k] - a.$at[k]);
      isBox(shift, [30, -20], 1, `${name} ${at}`);
      assert.deepEqual(after.filter((_, k) => k !== at).map(({ $at, ...rest }) => rest), before.filter((_, k) => k !== at).map(({ $at, ...rest }) => rest));
      assert.equal(await s.field('w').count(), name === 'path' || name === 'polygon' ? 1 : 0, name);
    }
    // The size of a path and a polygon. The left upper corner stays.
    const list = await s.svg(), select = at => s.page.locator('[data-el-select]').nth(list.length - 1 - at).click();
    await select(2);
    await s.type('[data-pr-w]', 300);
    await s.type('[data-pr-h]', 50);
    const [x, y] = list[2].$box;
    isBox((await s.svg())[2].$box, [x, y, 300, 50], .5, 'path');
    await select(3);
    await s.type('[data-pr-h]', 300);
    assert.deepEqual((await s.svg())[3].points, '80,30 180,30 130,330');
    // An upright line has no width that could grow.
    await select(5);
    assert.deepEqual([await s.field('w').isDisabled(), await s.field('h').isDisabled()], [true, false]);
    // The line of text gets higher from its foot when the letters grow, and the field shows that.
    await select(0);
    const top = Number(await s.field('y').inputValue()), [{ y: foot }] = await s.svg();
    await s.type('[data-pr-size]', 80);
    near(Number(await s.field('y').inputValue()), top - 40, 2, 'Y of the larger text');
    assert.equal((await s.svg())[0].y, foot);
  }),
  vector('anchors are chosen, moved, added and deleted with the keyboard', async s => {
    await s.file('<path d="M100 100L300 100L300 300L100 300" fill="none" stroke="#000"/>');
    await s.pick('nodes');
    await s.keys('Enter');
    assert.equal(await s.said(), 'Anchor 1 of 4 at 100,100.');
    await s.keys('Enter', 'ArrowRight', 'Shift+ArrowDown');
    assert.equal(await s.said(), 'Anchor 2 of 4 at 301,110.');
    assert.deepEqual(pointsOf((await s.svg())[0]), [[100, 100], [301, 110], [300, 300], [100, 300]]);
    await s.keys('Delete');
    assert.equal(await s.said(), 'Anchor deleted. Anchor 2 of 3 at 300,300.');
    assert.deepEqual(pointsOf((await s.svg())[0]), [[100, 100], [300, 300], [100, 300]]);
    await s.keys('Shift+Enter');
    assert.equal(await s.said(), 'Anchor 1 of 3 at 100,100.');
    await s.type('[data-anchor-y]', 200);
    await s.page.locator('[data-anchor-add]').press('Enter');
    assert.deepEqual(pointsOf((await s.svg())[0]), [[100, 200], [200, 250], [300, 300], [100, 300]]);
    // The new one is chosen. Two anchors stay.
    for (let i = 0; i < 3; i++) await s.page.locator('[data-anchor-delete]').press('Enter');
    assert.match(await s.said(), /^A path needs two anchors/);
    assert.equal(await s.page.locator('[data-anchor-readout]').textContent(), 'Anchor 2 of 2');
    assert.equal(await s.rows(), 1);
    for (const [step, count] of [['Delete anchor', 3], ['Delete anchor', 4], ['Split segment', 3], ['Move anchor', 3]]) {
      await s.undo();
      assert.equal(await s.said(), 'Undo: ' + step);
      assert.equal(pointsOf((await s.svg())[0]).length, count, step);
    }
    // With the last anchor of an open path chosen, the new one is before it.
    await s.page.locator('[data-anchor-step="1"]').press('Enter');
    while (!/Anchor 3 of 3/.test(await s.said())) await s.page.locator('[data-anchor-step="1"]').press('Enter');
    await s.page.locator('[data-anchor-add]').press('Enter');
    assert.deepEqual(pointsOf((await s.svg())[0]), [[100, 100], [300, 300], [200, 300], [100, 300]]);
  }),
  vector('an anchor can be deleted by touch, and the hint of each tool stands once', async s => {
    const { page } = s;
    await s.file('<path d="M100 300L300 100L500 300L700 100" fill="none" stroke="#000" stroke-width="8"/>');
    await page.locator('[data-vector-tool=nodes]').tap();
    await page.locator('[data-anchor-delete]').tap();
    assert.match(await s.said(), /^Choose an anchor first/);
    const tap = async (x, y) => {
      await page.locator('[data-stage]').scrollIntoViewIfNeeded();
      const box = await page.locator('[data-stage]').boundingBox();
      await page.touchscreen.tap(box.x + x / 800 * box.width, box.y + y / 600 * box.height);
    };
    await tap(300, 100);
    await page.locator('[data-anchor-readout]').filter({ hasText: 'Anchor 2 of 4' }).waitFor();
    await page.locator('[data-anchor-delete]').tap();
    assert.deepEqual(pointsOf((await s.svg())[0]), [[100, 300], [500, 300], [700, 100]]);
    assert.match(await s.said(), /exported/);
    // A press beside all anchors chooses none.
    await tap(300, 550);
    await page.locator('[data-anchor-readout]').filter({ hasText: 'none chosen' }).waitFor();
    // A second tap on a segment adds an anchor, which the button takes away again.
    await page.evaluate(() => { const stage = document.querySelector('[data-stage]'), box = stage.getBoundingClientRect(); stage.dispatchEvent(new MouseEvent('dblclick', { clientX: box.x + box.width * 300 / 800, clientY: box.y + box.height * 300 / 600 })); });
    assert.equal(await page.locator('[data-anchor-readout]').textContent(), 'Anchor 2 of 4');
    await page.locator('[data-anchor-delete]').tap();
    assert.deepEqual(pointsOf((await s.svg())[0]), [[100, 300], [500, 300], [700, 100]]);
    for (const tool of await page.locator('[data-vector-tool]').evaluateAll(all => all.map(node => node.dataset.vectorTool))) {
      await page.locator(`[data-vector-tool=${tool}]`).tap();
      const texts = await page.locator('.vector-side .editor-group').first().locator('p').evaluateAll(all => all.filter(node => node.checkVisibility()).map(node => node.textContent.split(':')[0]));
      assert.equal(new Set(texts).size, texts.length, `${tool}: ${texts.join(' | ')}`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${tool}: nothing is wider than the page`);
    }
  }, phone),
];
