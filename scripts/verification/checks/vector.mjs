// Vector Studio without a pointer and by touch: shapes and text are added and moved with the keyboard, every element has
// fields for its place, and anchors can be added and deleted with buttons. Labels name the element, and the focus can be seen.
import assert from 'node:assert/strict';
import { near } from '../compare.mjs';
import { silentNumbers } from '../other-browsers.mjs';
import { different, inStudio, pngLink, shownInPage } from './browsers-pictures.mjs';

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
// Opens an SVG file of 200 by 200 units and counts the pixels, of 200 by 200, in which the exported SVG, the PNG and the artboard
// are clearly different from the browser's own drawing of the file. `shown` counts those that are not transparent there.
// Firefox and Safari put the edges of pictures inside of pictures up to one pixel beside those of shapes, so there a neighbour may match.
async function compared(s, inner, attributes = 'viewBox="0 0 200 200" width="200" height="200"', opened = '', alike = attributes) {
  const { page } = s, [markup, wanted] = [attributes, alike].map(own => `<svg xmlns="http://www.w3.org/2000/svg" ${own}>${inner}</svg>`);
  await page.evaluate(() => { document.querySelector('.vector-studio [role=status]').textContent = ''; });
  await page.locator('[data-open]').setInputFiles({ name: 'a.svg', mimeType: 'image/svg+xml', buffer: opened ? Buffer.from(opened.split(',')[1], 'base64') : Buffer.from(markup) });
  await page.waitForFunction(() => /^Imported/.test(document.querySelector('.vector-studio [role=status]').textContent));
  const said = await s.said(), links = [];
  for (const kind of ['svg', 'png']) {
    await page.evaluate(kind => { document.querySelector('[data-export-link]').innerHTML = ''; document.querySelector('[data-png-scale]').value = '1'; document.querySelector(`[data-export-${kind}]`).click(); }, kind);
    await page.waitForSelector('[data-export-link] a', { state: 'attached' });
    // The next export withdraws this link.
    links.push(await page.locator('[data-export-link] a').evaluate(async link => {
      const blob = await (await fetch(link.href)).blob(), reader = new FileReader();
      return new Promise(resolve => { reader.onload = () => resolve(reader.result); reader.readAsDataURL(blob); });
    }));
  }
  return { said, out: links[0], ...await page.evaluate(async ([original, svg, png]) => {
    const drawn = async from => {
      const image = typeof from === 'string' ? Object.assign(new Image(), { src: from }) : from, to = Object.assign(document.createElement('canvas'), { width: 200, height: 200 }).getContext('2d', { willReadFrequently: true });
      await image.decode?.();
      to.drawImage(image, 0, 0, 200, 200);
      return to.getImageData(0, 0, 200, 200).data;
    };
    const wanted = await drawn(original), places = [...Array(wanted.length / 4).keys()].map(i => i * 4);
    const near = /Chrome/.test(navigator.userAgent) ? [0] : [0, -1, 1].flatMap(x => [0, -200, 200].map(y => (x + y) * 4));
    const isOther = (seen, i, j) => [0, 1, 2, 3].some(k => Math.abs((k < 3 ? wanted[i + k] * wanted[i + 3] / 255 : wanted[i + 3]) - (k < 3 ? seen[j + k] * seen[j + 3] / 255 : seen[j + 3])) > 40);
    const count = (seen, some = () => true) => places.filter(i => some(i) && near.every(by => !(i + by >= 0 && i + by < seen.length) || isOther(seen, i, i + by))).length;
    // The artboard lies on a background, so only what is opaque can be compared.
    return { shown: places.filter(i => wanted[i + 3] > 40).length, svg: count(await drawn(svg)), png: count(await drawn(png)), stage: count(await drawn(document.querySelector('[data-stage]')), i => wanted[i + 3] === 255) };
  }, ['data:image/svg+xml;charset=utf-8,' + encodeURIComponent(wanted), ...links]) };
}
// With `again`, the exported SVG is opened as well and has to look the same. A file can come with other attributes for the svg
// element that make the same drawing at another size.
async function allAlike(s, files, again = false) {
  const said = {};
  for (const [name, file] of Object.entries(files)) {
    const [inner, attributes, alike] = [file].flat(), first = await compared(s, inner, attributes, '', alike);
    for (const [round, { shown, ...seen }] of [first, ...again ? [await compared(s, inner, attributes, first.out, alike)] : []].entries()) {
      assert.ok(shown > 100, `${name}: the file shows something`);
      // A turned edge can be one pixel off on the artboard, which has a selection frame as well. The PNG has twice the size of
      // the drawing, and there Firefox smooths the edge of a clip path in another way.
      for (const [where, most] of [['svg', 60], ['png', process.env.ENGINE === 'firefox' ? 150 : 60], ['stage', 400]]) assert.ok(seen[where] <= most, `${name}${round ? ', opened again' : ''}: ${seen[where]} of ${shown} pixels are different in the ${where}. ${seen.said}`);
    }
    said[name] = first.said;
  }
  return said;
}
// Drawings in which a <use> stands in what it refers to, itself or through another one, and in which a style rule tells the
// original from what is shown.
const circles = {
  'a group in itself': '<style>g{fill:lime}rect~#n4{fill:red}</style><rect width="5" height="5"/><g id="n4"><use href="#n4" x="40"/><circle cx="30" cy="30" r="18"/></g>',
  'two groups in each other': '<style>g{fill:lime}rect~#p,rect~#q{fill:red}</style><rect width="5" height="5"/><g id="p"><circle cx="30" cy="30" r="18"/><use href="#q" x="50"/></g><g id="q"><path d="M0 60h20v20H0z"/><use href="#p" x="90" y="60"/></g><use href="#q" x="20" y="100"/>',
  'groups in a group that is reused': '<style>rect~g{fill:red}</style><rect width="5" height="5"/><g id="a"><g id="b"><circle cx="30" cy="30" r="18"/><use href="#b" y="60"/></g></g><use href="#b" x="100" y="100"/><use href="#a" x="100"/>',
  'without a rule for it': '<g id="a"><g id="b"><circle cx="30" cy="30" r="18"/><g><use href="#b" y="60"/></g></g></g><use href="#a" x="100"/>',
};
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
  vector('shapes in a row stay on the artboard and in its visible part, each in a place of its own', async s => {
    const { page } = s;
    for (const [box, zoom] of [['24 24'], ['1600 200'], ['800 600', 400]]) {
      await s.file('', box);
      await s.keys('r');
      if (zoom) await page.evaluate(zoom => {
        const slider = document.querySelector('[data-zoom-slider]');
        slider.value = zoom;
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('[data-stage-wrap]').scrollTo(1100, 900);
      }, zoom);
      await page.locator('[data-stage]').focus();
      const seen = await page.evaluate(wide => {
        const [stage, wrap] = ['[data-stage]', '[data-stage-wrap]'].map(name => document.querySelector(name).getBoundingClientRect()), unit = wide / stage.width;
        return [Math.max(0, wrap.left - stage.left), Math.max(0, wrap.top - stage.top), Math.min(stage.width, wrap.right - stage.left), Math.min(stage.height, wrap.bottom - stage.top)].map(value => value * unit);
      }, Number(box.split(' ')[0]));
      const said = [];
      for (let i = 0; i < 30; i++) { await s.keys('Enter'); said.push(await s.said()); }
      const made = (await s.svg()).map(({ x, y, width, height }) => [x, y, width, height].map(Number)), pad = zoom ? 1 : .01;
      assert.equal(made.length, 30);
      for (const [i, [x, y, w, h]] of made.entries()) assert.ok(x >= seen[0] - pad && y >= seen[1] - pad && x + w <= seen[2] + pad && y + h <= seen[3] + pad, `${box}: number ${i + 1} at ${x},${y} with ${w}×${h}, visible ${seen}`);
      assert.equal(new Set(made.map(([x, y]) => `${x},${y}`)).size, 30, box);
      assert.match(said[0], /^Added Rectangle in the middle, at [\d.]+,[\d.]+\. The arrow keys/);
      for (const text of said.slice(1)) assert.match(text, /^Added Rectangle at [\d.]+,[\d.]+\. The arrow keys/);
    }
  }),
  vector('the controls of each row in Elements name their element, also after renaming it (rest-51 006)', async s => {
    const { page } = s, labels = () => page.locator('[data-el-row]').evaluateAll(rows => rows.map(row => [...row.querySelectorAll('button,input')].map(node => node.getAttribute('aria-label'))));
    const forName = (kind, name) => [`${kind}, ${name}`, `Name of ${name}`, `Bring ${name} forward`, `Send ${name} backward`, `Duplicate ${name}`, `Delete ${name}`];
    await s.file('<rect id="Door" width="50" height="50"/><circle id="Knob" cx="200" cy="200" r="20"/>');
    const names = await page.locator('[data-el-name]').evaluateAll(all => all.map(node => node.value));
    assert.deepEqual(await labels(), [forName('ellipse', names[0]), forName('rect', names[1])]);
    // Characters with a meaning in markup or in patterns stay as typed. Tab confirms the name.
    for (const name of ['Say "$& * <b>" & ü', 'Handle']) {
      await page.locator('[data-el-name]').first().fill(name);
      await s.keys('Tab');
      assert.deepEqual((await labels())[0], forName('ellipse', name));
    }
    await s.undo();
    assert.deepEqual((await labels())[0], forName('ellipse', 'Say "$& * <b>" & ü'));
    // Without a name, the kind stands for it. Those with the same name are counted.
    await page.locator('[data-el-name]').first().fill('');
    await s.keys('Tab');
    assert.deepEqual((await labels())[0], forName('ellipse', 'ellipse'));
    await page.locator('[data-el-name]').first().fill(names[1]);
    await s.keys('Tab');
    assert.deepEqual(await labels(), [forName('ellipse', `${names[1]} (1 of 2)`), forName('rect', `${names[1]} (2 of 2)`)]);
    await page.getByRole('button', { name: `Delete ${names[1]} (1 of 2)`, exact: true }).click();
    assert.deepEqual(await labels(), [forName('rect', names[1])]);
  }),
  vector('Width can be changed as soon as an upright path has one', async s => {
    for (const change of ['key', 'field']) {
      await s.file('<path d="M50 50L50 150L50 300" stroke="#000" fill="none"/>');
      const state = async () => [await s.field('w').inputValue(), await s.field('w').isDisabled(), await s.field('h').isDisabled()];
      assert.deepEqual(await state(), ['0', true, false]);
      await s.pick('nodes');
      await s.keys('Enter');
      if (change === 'key') await s.keys('Shift+ArrowRight', 'Shift+ArrowRight');
      else await s.type('[data-anchor-x]', 70);
      assert.deepEqual(await state(), ['20', false, false], change);
      await s.type('[data-pr-w]', 100);
      assert.deepEqual(pointsOf((await s.svg())[0]), [[150, 50], [50, 150], [50, 300]]);
      await s.type('[data-anchor-x]', 50);
      assert.deepEqual(await state(), ['0', true, false], change);
    }
  }),
  vector('Delete in the list of elements removes the element, although one of its anchors was chosen', async s => {
    const { page } = s, row = page.locator('[data-el-select]').nth(1);
    for (const again of [true, false]) {
      await s.file('<path d="M50 50L50 150L200 300" stroke="#000" fill="none"/><path d="M300 50L400 150L500 300" stroke="#000" fill="none"/>');
      await row.press('Enter');
      await s.pick('nodes');
      await s.keys('Enter');
      assert.equal(await s.said(), 'Anchor 1 of 3 at 50,50.');
      if (again) {
        await row.press('Enter');
        assert.equal(await page.locator('[data-anchor-readout]').textContent(), '3 anchors, none chosen.');
      } else await page.locator('[data-el-back]').nth(1).focus();
      await s.keys('Delete');
      assert.equal(await s.rows(), 1);
      assert.deepEqual(pointsOf((await s.svg())[0]), [[300, 50], [400, 150], [500, 300]]);
    }
  }),
  vector('Enter on a slider adds no shape and leaves the focus where it is', async s => {
    await s.pick('rect');
    await s.keys('Enter');
    const focused = name => s.page.evaluate(name => document.activeElement.hasAttribute(name), name);
    for (const name of ['data-pr-opacity', 'data-zoom-slider']) {
      await s.page.locator(`[${name}]`).focus();
      await s.keys('ArrowLeft', 'Enter');
      assert.deepEqual([await s.rows(), await focused(name)], [1, true], name);
    }
    assert.equal(await s.page.locator('[data-pr-opacity-value]').textContent(), '99%');
    // With an anchor to go to, it is the same.
    await s.file('<path d="M50 50L50 150L200 300" stroke="#000" fill="none"/>');
    await s.keys('n');
    await s.page.locator('[data-pr-opacity]').focus();
    await s.keys('Enter');
    assert.ok(await focused('data-pr-opacity'));
    // Where no control has the focus, Enter still adds one.
    await s.keys('e');
    await s.page.evaluate(() => document.activeElement.blur());
    await s.keys('Enter');
    assert.equal(await s.rows(), 2);
  }),
  ...[{}, phone].map(options => vector(`the frame around the artboard with the keyboard can be seen at every zoom${options === phone ? ', also on a phone' : ''}`, async s => {
    const { page } = s;
    for (const zoom of ['zoom-fit', 'zoom-200']) {
      await page.evaluate(zoom => { document.querySelector(`[data-menu-action=${zoom}]`).click(); document.querySelector('[data-stage-wrap]').scrollTo(300, 300); }, zoom);
      await s.pick('hand');
      await page.evaluate(() => document.querySelector('[data-stage-wrap]').scrollIntoView({ block: 'center' }));
      const frame = await page.locator('[data-stage-wrap]').boundingBox(), size = page.viewportSize();
      const sides = { left: [frame.x - 5, frame.y + 20, 10, 50], right: [frame.x + frame.width - 5, frame.y + 20, 10, 50], above: [frame.x + 20, frame.y - 5, 50, 10], below: [frame.x + 20, frame.y + frame.height - 5, 50, 10] };
      const shots = async () => Object.fromEntries(await Array.fromAsync(Object.entries(sides).filter(([, [x, y, w, h]]) => x >= 0 && y >= 0 && x + w <= size.width && y + h <= size.height), async ([side, [x, y, width, height]]) => [side, (await page.screenshot({ clip: { x, y, width, height } })).toString('base64')]));
      const on = await shots();
      await page.evaluate(() => document.activeElement.blur());
      const off = await shots();
      assert.ok(on.left && on.right && (on.above || on.below), 'the box is on the screen');
      assert.deepEqual(Object.keys(on).filter(side => on[side] === off[side]), [], zoom);
    }
  }, options)),
  vector('a clip path and a filter of a reused shape move with its x and y', async s => {
    const clip = '<clipPath id="c"><rect width="50" height="50"/></clipPath>', square = '<rect id="p" width="90" height="90" fill="#c00"/>', yellow = '<rect width="200" height="200" fill="#fc0"/>';
    const said = await allAlike(s, {
      'x and y': `<defs>${clip}${square}</defs><use href="#p" x="100" y="100" clip-path="url(#c)"/>`,
      'in percent': `<defs>${clip}${square}</defs><use href="#p" x="50%" y="50%" clip-path="url(#c)"/>`,
      'in a style': `<defs>${clip}${square}</defs><use href="#p" style="x:100px;y:100px" clip-path="url(#c)"/>`,
      'in percent in a style': `<defs>${clip}${square}</defs><use href="#p" style="x:50%;y:50%" clip-path="url(#c)"/>`,
      'as a sum in a style': `<defs>${clip}${square}</defs><use href="#p" x="5" style="x:calc(40% + 20px);y:calc(50% - 20px)" clip-path="url(#c)"/>`,
      'in percent of an inner picture': `<defs>${clip}${square}</defs><svg width="180" height="180" viewBox="0 0 400 200"><use href="#p" style="x:50%;y:50%" clip-path="url(#c)"/></svg>`,
      turned: `<defs>${clip}${square}</defs><use href="#p" x="100" y="20" transform="rotate(30)" clip-path="url(#c)"/>`,
      symbol: '<defs><clipPath id="c"><rect width="40" height="40"/></clipPath><symbol id="s" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12"/></symbol></defs><use href="#s" x="100" y="100" width="80" height="80" clip-path="url(#c)"/>',
      blending: `${yellow}<defs>${clip}<rect id="p" width="90" height="90" fill="#0cf"/></defs><use href="#p" x="100" y="100" clip-path="url(#c)" style="mix-blend-mode:multiply"/>`,
      'under a square': `${yellow}<defs>${clip}${square}</defs><g opacity=".5"><use href="#p" x="100" y="100" clip-path="url(#c)"/><rect x="120" y="120" width="60" height="60"/></g>`,
      'beside a square': `${yellow}<defs>${clip}${square}</defs><g opacity=".5"><use href="#p" x="100" y="100" clip-path="url(#c)"/><rect x="10" y="10" width="60" height="60"/></g>`,
      'filter under a square': `${yellow}<defs><filter id="c" filterUnits="userSpaceOnUse" x="0" y="0" width="60" height="60"><feOffset dx="5"/></filter>${square}</defs><g opacity=".5"><use href="#p" x="100" y="100" filter="url(#c)"/><rect x="120" y="120" width="60" height="60"/></g>`,
    });
    assert.match(said['under a square'], /transparent groups/);
    assert.match(said['beside a square'], /: 3 elements/, 'a square beside it can still be edited');
    // The frame around the element lies where the part is.
    await s.file(`<defs>${clip}${square}</defs><use href="#p" x="100" y="110" clip-path="url(#c)"/>`, '200 200');
    await s.page.locator('[data-el-row] .el-kind').first().click();
    assert.deepEqual(await Promise.all(['x', 'y'].map(async side => Number(await s.field(side).inputValue()))), [100, 110]);
  }),
  vector('reused lines that cross in a transparent group stay together, and those apart can be edited', async s => {
    const cross = '<path d="M4 12H20"/><path d="M12 4V20"/>', apart = '<path d="M4 6H20"/><path d="M4 18H20"/>', red = 'stroke="#c00" stroke-width="4" fill="none"', small = 'viewBox="0 0 25 25" width="200" height="200"';
    const together = await allAlike(s, {
      group: [`<defs><g id="x">${cross}</g></defs><g opacity=".5" ${red}><use href="#x"/></g>`, small],
      symbol: [`<symbol id="x" viewBox="0 0 24 24">${cross}</symbol><g opacity=".5" ${red}><use href="#x" width="24" height="24"/></g>`, small],
      'use in the group': [`<defs><g id="x">${cross}</g><g id="y"><use href="#x"/></g></defs><g opacity=".5"><g ${red}><use href="#y"/></g></g>`, small],
      'use of a use': [`<defs><g id="x">${cross}</g><use id="y" href="#x"/></defs><g opacity=".5" ${red}><use href="#y"/></g>`, small],
      'opacity on the use': [`<defs><g id="x">${cross}</g><g id="y"><use href="#x"/></g></defs><use href="#y" opacity=".5" ${red}/>`, small],
      'opacity of the drawing': [`<defs><g id="x">${cross}</g></defs><use href="#x" ${red}/>`, `${small} opacity=".5"`],
      'clip path that cuts nothing': [`<defs><clipPath id="c"><rect width="25" height="25"/></clipPath><g id="x">${cross}</g></defs><g opacity=".5" ${red}><g clip-path="url(#c)"><use href="#x"/></g></g>`, small],
    });
    for (const [name, said] of Object.entries(together)) assert.match(said, /: 1 element .*transparent groups/, name);
    const edited = await allAlike(s, {
      apart: [`<defs><g id="x">${apart}</g></defs><g opacity=".5" ${red}><use href="#x"/></g>`, small],
      // The first group stays together, and what it reuses can be edited in the other place.
      twice: [`<defs><g id="x">${apart}</g></defs><g opacity=".5" ${red}><use href="#x"/><path d="M12 2V22"/></g><use href="#x" ${red} transform="rotate(90 12 12)"/>`, small],
    });
    assert.match(edited.apart, /: 2 elements (?!.*stay)/);
    assert.match(edited.twice, /: 3 elements .*1 part stays .*transparent groups/);
  }),
  vector('icons without a width and a height keep their size in parts that stay as in the file', async s => {
    const lines = '<path d="M4 12H20"/><path d="M12 4V20"/>', icon = `<symbol id="x" viewBox="0 0 24 24">${lines}</symbol>`, red = 'stroke="#c00" stroke-width="4" fill="none"', small = 'viewBox="0 0 24 24" width="200" height="200"', faded = `opacity=".5" ${red}`;
    const said = await allAlike(s, {
      symbol: [`${icon}<g ${faded}><use href="#x"/></g>`, small],
      'larger drawing': `${icon}<g ${faded}><use href="#x"/></g>`,
      'only a width': [`${icon}<g ${faded}><use href="#x" width="24"/></g>`, small],
      'svg element': [`<defs><svg id="x" viewBox="0 0 24 24">${lines}</svg></defs><g ${faded}><use href="#x"/></g>`, small],
      'svg in the group': [`<g ${faded}><svg viewBox="0 0 24 24">${lines}</svg></g>`, small],
      'svg around the group': [`<svg viewBox="0 0 24 24"><g ${faded}>${lines}</g></svg>`, small],
      'opacity on the use': [`${icon}<use href="#x" ${faded}/>`, small],
      'use of a group': [`${icon}<defs><g id="y"><use href="#x"/></g></defs><g ${faded}><use href="#y"/></g>`, small],
      'clip path': [`${icon}<clipPath id="c"><circle cx="12" cy="12" r="8"/></clipPath><g clip-path="url(#c)" ${red}><use href="#x"/></g>`, small],
      mask: [`${icon}<mask id="k" stroke="#fff" stroke-width="4"><use href="#x"/></mask><rect width="24" height="24" fill="#c00" mask="url(#k)"/>`, small],
      pattern: [`${icon}<pattern id="k" width="24" height="24" patternUnits="userSpaceOnUse" ${red}><use href="#x"/></pattern><rect width="24" height="24" fill="url(#k)"/>`, small],
      marker: [`${icon}<marker id="k" markerWidth="24" markerHeight="24" refX="12" refY="12" markerUnits="userSpaceOnUse" ${red}><use href="#x"/></marker><path d="M2 12H12" stroke="#00c" marker-end="url(#k)"/>`, small],
      'percent in what is reused': '<defs><rect id="x" width="50%" height="50%"/></defs><use href="#x" filter="opacity(.5)"/>',
    });
    assert.match(said.symbol, /: 1 element .*transparent groups/);
  }),
  vector('rules that name groups count for the same elements in parts that stay as in the file, also when the export is opened', async s => {
    const media = css => `<style>@media (min-width:1px){${css}}</style>`, circle = '<defs><circle id="k" r="10"/></defs>', use = '<use href="#k" x="150" y="40"/>', square = '<rect x="20" y="20" width="80" height="80"/>';
    const colors = '<linearGradient id="g"><stop stop-color="#c00"/><stop offset="1" stop-color="#00c"/></linearGradient>', filled = '<rect x="20" y="20" width="80" height="80" fill="url(#g)"/>', size = 'viewBox="0 0 200 200" width="200" height="200"';
    await allAlike(s, {
      'not in a group': `${media('rect:not(g rect){fill:#0a0}')}${square}<g><rect x="120" y="20" width="60" height="60"/></g>`,
      'not in a group, with a use': `${media('rect:not(g rect){fill:#0a0}')}${circle}${square}${use}`,
      'in a group': `${media('g rect{fill:#0a0}')}${colors}${circle}${filled}${use}`,
      'for everything': `${media('*{opacity:.7}g{opacity:.3}')}${circle}${square}${use}`,
      'for the drawing': `${media(':root{fill:#c00}:root>g{stroke:#00c}')}<defs><g id="k"><circle r="10"/><g><circle cx="20" r="10"/></g></g></defs><g id="j" fill="#0a0"><rect width="40" height="40"/></g>${use}<use href="#j" x="60" y="60"/>`,
      'not for the drawing': `${media('g:not(:root) rect{fill:#c00}g:not(:root){stroke:#00c;stroke-width:5px}')}<defs><g id="k"><rect width="30" height="30"/></g></defs><use href="#k" x="50" y="50"/>`,
      'a gradient in a group': `${media('g stop{stop-color:#0a0}')}<g>${colors}</g>${filled}`,
      'blending over the whole drawing': [`${media('rect:not(g rect){fill:#0a0}')}<rect width="90" height="90" style="mix-blend-mode:multiply"/><rect x="40" y="40" width="90" height="90" fill="#fc0" style="mix-blend-mode:multiply"/>`, `${size} opacity=".8"`],
    }, true);
  }),
  vector('elements stay together when a rule that stays asks for their neighbors or their position', async s => {
    const media = css => `<style>@media (min-width:1px){${css}}</style>`, two = '<circle cx="50" cy="50" r="30"/><circle cx="140" cy="50" r="30"/>', below = `<g transform="translate(0 100)">${two}</g>`;
    const said = await allAlike(s, {
      neighbor: `${media('rect+circle{fill:#0a0}')}<rect x="20" y="20" width="60" height="60"/><circle cx="140" cy="50" r="30"/>`,
      'neighbor of what the pointer is on': `<style>rect:hover~circle{fill:red}@media (min-width:1px){rect+circle{fill:#0a0}}</style><rect x="20" y="20" width="60" height="60"/><circle cx="140" cy="50" r="30"/>`,
      number: `${media('circle:nth-child(2){fill:#0a0}')}${two}`, // The style block is the first child.
      'the style block': `${media('style+circle{fill:#0a0}')}${two}`,
      'a group behind the style block': `${media('style+.o .x{fill:#0a0}')}<g class="o"><rect class="x" width="50" height="50"/></g><g class="o"><rect class="x" x="90" width="50" height="50"/></g>`,
      'a title and a description': `${media('title+circle{fill:#0a0}desc~circle{stroke:#c00;stroke-width:9px}')}<title>t</title>${two}<desc>d</desc><circle cx="140" cy="150" r="30"/>`,
      'an empty style block': `<style/>${two}${media('style:first-child+circle{fill:#0a0}')}`,
      'a title with a border around the drawing': [`${media('title+circle{fill:#0a0}')}<title>t</title>${two}`, 'viewBox="0 0 200 200" width="200" height="200" style="padding:20px;border:5px solid #00c"'],
      'a style block in a group': `<g>${media('style~circle:last-child{fill:#0a0}')}${two}</g>${below}`,
      'number behind a title': `<title>t</title><desc>d</desc>${two}${media('circle:nth-child(3){fill:#0a0}circle:nth-last-child(2){stroke:#c00;stroke-width:9px}')}`,
      'number behind a script': `<script>1</script>${two}${media('circle:nth-child(3){fill:#0a0}')}`,
      'thick line': `${media('circle:nth-child(3){stroke:#0a0;stroke-width:50px}')}${two}`,
      'number of a group': `${media('g:nth-of-type(2) circle{fill:#0a0}')}<g>${two}</g>${below}`,
      'one of several': `${media(':is(g:last-of-type circle, rect):not(:hover){fill:#0a0}')}<g>${two}</g>${below}`,
      'what is in a group': `${media('g:has(rect) circle{fill:#0a0}')}<g>${two}<rect x="10" y="100" width="20" height="20"/></g>${below}`,
      'an id with a digit in front': `${media('#\\31 0 circle:last-child{fill:#0a0}')}<g id="10">${two}</g>`,
      padding: [`${media('circle:nth-child(3){fill:#0a0}')}<title>t</title>${two}`, 'viewBox="0 0 200 200" width="200" height="200" style="padding:20px"'],
      'one group': `${media('.a>:last-child{fill:#0a0}')}<g class="a">${two}</g><rect x="20" y="100" width="50" height="50"/><rect x="120" y="100" width="50" height="50" fill="#c00"/>`,
      'no neighbors': `${media('circle{fill:#0a0}')}${two}`,
    }, true);
    assert.match(said.neighbor, /: 1 element .*style rules that look at neighbors\./);
    assert.match(said['one group'], /: 3 elements .*1 part stays/, 'what the rule cannot mean can be edited');
    assert.match(said['no neighbors'], /: 2 elements/);
  }),
  vector('names of groups are said to be left out only when they are', async s => {
    const file = async (inner, opened) => { const { said, out } = await compared(s, inner, undefined, opened); return [/names and labels of groups/.test(said), Buffer.from(out.split(',')[1], 'base64').toString(), out]; };
    const rule = '<style>@media (min-width:1px){.w rect{fill:red}}</style>', group = '<g class="w"><rect width="50" height="50"/></g>';
    const [isSaid, out, link] = await file(rule + group);
    assert.ok(!isSaid && out.includes('<g class="w"><rect'), out);
    const [isSaidAgain, again] = await file(rule + group, link);
    assert.ok(!isSaidAgain && again.includes('<g class="w"><rect'), again);
    assert.ok((await file(`${rule}${group}<g aria-label="Sun"><circle cx="100" cy="100" r="20"/></g>`))[0], 'a label is not in the export');
    assert.ok((await file(`${rule}<g class="w"><title>Sun</title><rect width="50" height="50"/></g>`))[0], 'a title is not in the export');
    assert.ok((await file(group))[0], 'without a rule the class is not in the export');
  }),
  vector('a file with a far too large width or height gets a usual artboard, also without a viewBox', async s => {
    const { page } = s, lost = /Left out of a\.svg: a width or height that is too large\./;
    const file = async (attributes, inner = '<rect width="50" height="50"/>') => {
      await page.evaluate(() => { document.querySelector('.vector-studio [role=status]').textContent = ''; });
      await page.locator('[data-open]').setInputFiles({ name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${inner}</svg>`) });
      await page.waitForFunction(() => /^Imported/.test(document.querySelector('.vector-studio [role=status]').textContent));
      return [await s.said(), await Promise.all(['w', 'h'].map(async side => Number(await page.locator(`[data-board-${side}]`).inputValue())))];
    };
    for (const [attributes, board] of [['width="1e9" height="1e9"', [800, 600]], ['width="1e400" height="10"', [800, 10]], ['style="width:1e9px;height:50px"', [800, 50]], ['width="1e9" height="1e9" viewBox="0 0 100 100"', [100, 100]]]) {
      const [said, seen] = await file(attributes);
      assert.deepEqual(seen, board, attributes);
      // To Firefox and Safari 1e400 is no number, so there the width counts as not given.
      if (!attributes.includes('1e400')) assert.match(said, lost, attributes);
    }
    for (const attributes of ['width="50000" height="40000"', 'viewBox="0 0 50000 40000"']) {
      const [said, seen] = await file(attributes);
      assert.deepEqual(seen, [500, 400], attributes);
      assert.doesNotMatch(said, lost);
      const [shape] = await s.svg();
      assert.deepEqual([shape.width, shape.height], ['0.5', '0.5']);
    }
    assert.deepEqual((await file('width="5" height="5"'))[1], [5, 5]);
    // The drawing keeps its proportions, and a PNG can be made.
    await allAlike(s, {
      large: ['<rect width="50%" height="50%" fill="#c00"/><rect x="50%" width="50%" height="20%" filter="opacity(.5)"/>', 'width="20000" height="20000"'],
      // Firefox itself draws nothing of so large a file with padding, so this is compared with a small one.
      padding: ['<rect width="5000" height="5000" fill="#c00"/>', 'width="20000" height="20000" style="padding:1000px"', 'viewBox="0 0 20000 20000" width="200" height="200" style="padding:10px"'],
    });
  }),
  vector('the tabs of the New dialog say which one is chosen', async s => {
    const { page } = s, tab = name => page.getByRole('tab', { name, exact: true });
    await page.locator('[data-create-open]').first().click();
    const chosen = () => page.getByRole('tab', { selected: true }).allTextContents();
    assert.deepEqual(await chosen(), ['Artboard sizes']);
    await tab('Custom').click();
    assert.deepEqual(await chosen(), ['Custom']);
    assert.equal(await page.locator('.create-tabs [aria-pressed]').count(), 0);
  }),
  vector('icons and inner pictures keep their size and place where the browser gives an inner svg element the matrix of its parent', async s => {
    // Firefox does that. Here the page that the drawing is laid out in does it too.
    await s.page.evaluate(() => {
      const isOutside = window => { const { document: page, SVGSVGElement: { prototype } } = window, ask = prototype.getScreenCTM; prototype.getScreenCTM = function () { return this === page.documentElement ? ask.call(this) : this.parentNode.getScreenCTM(); }; };
      document.addEventListener('load', event => { if (event.target.localName === 'iframe' && event.target.contentDocument?.documentElement.localName === 'svg') { isOutside(event.target.contentWindow); document.documentElement.dataset.asked = 'yes'; } }, true);
    });
    const line = 'fill="lime" stroke="red"', said = await allAlike(s, {
      icon: '<symbol id="s" viewBox="0 0 24 24" fill="none" stroke="#05c" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></symbol><use href="#s" x="20" y="20" width="96" height="96"/>',
      symbol: `<symbol id="s" viewBox="0 0 10 10"><rect width="10" height="10" ${line} stroke-width="3"/></symbol><use href="#s" x="20" y="20" width="100" height="100"/>`,
      inner: `<svg x="50" y="50" width="100" height="100"><rect width="100" height="100" ${line} stroke-width="30"/></svg>`,
      'inner in inner': `<svg x="50" y="50" width="100" height="100" viewBox="0 0 10 10"><svg x="2" y="2" width="6" height="6" viewBox="0 0 3 3"><rect x="1" y="1" width="1" height="1" ${line} stroke-width=".5"/></svg></svg>`,
      transparent: '<svg x="50" y="50" width="100" height="100" viewBox="0 0 10 10" opacity=".5"><rect width="6" height="6" fill="red"/><rect x="3" y="3" width="6" height="6" fill="#00c"/></svg>',
      padding: ['<rect x="20" y="20" width="100" height="100" fill="red"/>', 'viewBox="0 0 200 200" width="200" height="200" style="padding:20px"'],
    });
    assert.equal(await s.page.evaluate(() => document.documentElement.dataset.asked), 'yes', 'the drawing is laid out in a page of its own');
    assert.match(said.icon, /: 2 elements (?!.*stay)/);
  }),
  vector('style rules of a file that move groups do not move inner pictures, and those that move the drawing count once', async s => {
    const media = css => `<style>@media (min-width:1px){${css}}</style>`, card = '<svg x="20" y="20" width="60" height="60"><rect width="90" height="90" fill="red"/></svg>';
    const size = 'viewBox="0 0 200 200" width="200" height="200"';
    await allAlike(s, {
      moved: media('g{transform:translate(90px,0)}') + card,
      'moved in every case': media('g{transform:translate(90px,0)!important}') + card,
      'moved, enlarged and turned': media('g{translate:90px 0;scale:2;rotate:30deg}') + card,
      'hidden groups': media('g{display:none}') + card,
      'with a group': '<style>@media (prefers-reduced-motion:no-preference){g{transform:translateX(60px)}}</style><g><rect y="120" width="40" height="40"/></g><svg x="20" y="20" width="60" height="60" opacity=".5"><rect width="40" height="40" fill="red"/><circle cx="40" cy="40" r="20"/></svg>',
      'every element': media('*{transform:translate(20px,0)}') + card,
      'the drawing': media('svg{transform:translate(20px,30px)}') + card,
      'the drawing with padding': [media(':root{transform:translate(30px,10px)}') + card, `${size} style="padding:20px"`],
    });
  }),
  vector('Ctrl+Z in a field takes back what the arrow keys did there, and leaves typed text and other fields to the browser', async s => {
    const { page } = s;
    await s.file('<path d="M20 20L80 20L80 90Z" fill="red"/>', '200 200');
    await page.locator('[data-el-row] .el-kind').first().click();
    const value = key => page.locator(key).inputValue();
    for (const field of ['[data-pr-x]', '[data-anchor-x]']) {
      if (field === '[data-anchor-x]') { await s.pick('nodes'); await s.keys('Enter'); }
      const before = await value(field);
      await page.locator(field).focus();
      await s.keys('ArrowUp', 'ArrowUp');
      const after = await value(field);
      assert.ok(Number(after) > Number(before), field);
      for (let i = 0; i < 5 && await value(field) !== before; i++) await s.keys('Control+z');
      assert.equal(await value(field), before, `${field}, back`);
      assert.ok(await page.evaluate(field => document.activeElement.matches(field), field), `${field} keeps the focus`);
      for (let i = 0; i < 5 && await value(field) !== after; i++) await s.keys('Control+y');
      assert.equal(await value(field), after, `${field}, again`);
    }
    // The size of the artboard counts only when it is applied, so nothing in the drawing is taken back from its fields.
    const drawing = JSON.stringify(await s.svg());
    await page.locator('[data-board-w]').focus();
    await s.keys('ArrowUp', 'Control+z');
    assert.equal(JSON.stringify(await s.svg()), drawing);
  }),
  vector('each press of an arrow key in a field is one step for Undo, also in a browser that sends no change for the value of its last one', async s => {
    const { page } = s;
    await s.file('<path d="M20 20L80 20L80 90Z" fill="red"/>', '200 200');
    await page.locator('[data-el-row] .el-kind').first().click();
    for (const selector of ['[data-pr-x]', '[data-anchor-x]']) {
      if (selector === '[data-anchor-x]') { await s.pick('nodes'); await s.keys('Enter'); }
      const field = page.locator(selector), start = Number(await field.inputValue()), values = [];
      await field.focus();
      // The third press brings back the value of the last event.
      for (const key of ['ArrowUp', 'ArrowUp', 'Control+z', 'ArrowUp', 'ArrowUp', 'Control+z', 'Control+z', 'Control+z']) { await s.keys(key); values.push(Number(await field.inputValue()) - start); }
      assert.deepEqual(values, [1, 2, 1, 2, 3, 2, 1, 0], selector);
    }
  }, { init: silentNumbers }),
  // Firefox measures these in the space around the viewBox, the other browsers in the space of the viewBox.
  vector('a clip path and a filter of an inner picture with a viewBox cut what they cut in this browser', async s => {
    const clip = '<clipPath id="c"><rect width="50" height="60"/></clipPath>', view = 'x="50" y="50" width="100" height="100" viewBox="0 0 50 50"', ball = '<circle cx="25" cy="25" r="25" fill="red"/>';
    await allAlike(s, {
      clip: `${clip}<svg ${view} clip-path="url(#c)">${ball}</svg>`,
      'clip in a moved group': `${clip}<g transform="translate(30 20) scale(.7)"><svg ${view} clip-path="url(#c)" opacity=".5">${ball}<rect width="20" height="20"/></svg></g>`,
      symbol: `${clip}<symbol id="s" viewBox="0 0 50 50" clip-path="url(#c)">${ball}</symbol><use href="#s" x="50" y="50" width="100" height="100"/>`,
      filter: `<filter id="c" filterUnits="userSpaceOnUse" x="0" y="0" width="50" height="60"><feOffset dx="0"/></filter><svg ${view} filter="url(#c)">${ball}</svg>`,
    });
  }),
  vector('elements that reuse what they stand in show no more than in the browser', async s => {
    const said = await allAlike(s, circles);
    assert.match(said['a group in itself'], /: 2 elements/);
  }),
  vector('rules for some screens that name an element or a part of it count where it is reused too', async s => {
    const logo = '<g id="logo"><path id="p" d="M0 0h50v50h-50z"/><rect id="q" x="55" width="20" height="50"/></g><use href="#logo" x="90" y="90"/>', media = css => `<style>svg #logo{fill:blue}@media screen{${css}}</style>`;
    await allAlike(s, {
      'the element': media('#logo path{fill:orange}') + logo,
      'the element itself': '<style>g #a{fill:blue}@media (min-width:1px){#a{stroke:red;stroke-width:6}}</style><g><path id="a" d="M10 10h50v50z"/></g><use href="#a" x="90" y="90"/>',
      'a part': media('#p{fill:orange}#logo #q{stroke:red;stroke-width:4}') + logo,
      'every other element': media('#logo :not(#p){fill:orange}') + logo,
      'an attribute': media('[id="logo"] path{fill:orange}[id$=q]{fill:lime}') + logo,
      'only the original': media('svg #logo path{fill:orange}#logo rect{fill:lime}') + logo,
      'rules in rules': media('#logo{#p{fill:lime}#q{fill:orange}}') + logo,
      'a rule about its neighbors': '<style>@media (min-width:1px){#m:only-child{stroke:#0a0;stroke-width:11px}}</style><g transform="translate(20 20)"><path id="m" d="M0 0h50v50z"/><rect x="70" width="30" height="30"/></g><g transform="translate(5 18)"><use href="#m" x="60" y="90"/></g>',
      'a rule about its 300 neighbors': `<style>@media (min-width:1px){#m:first-child{stroke:#0a0;stroke-width:11px}}</style><g>${'<rect width="9" height="9"/>'.repeat(300)}<path id="m" d="M20 20h50v50z"/></g><g><use href="#m" x="60" y="90"/></g>`,
      'reused in what is reused': `${media('#logo path{fill:orange}#o rect{fill:lime}')}<g id="o">${logo}</g><use href="#o" x="50" y="100"/>`,
    }, true);
  }),
  vector('a border of the svg element looks as in the browser, with every kind of line, round corners and uneven sides', async s => {
    const shape = '<path d="M60 60h80v60z" fill="#c00"/>', size = 'viewBox="0 0 200 200" width="200" height="200"', files = {}, rounds = {};
    // With round corners, a drawing looks as in a web page, which has room for its border on every side.
    const add = (name, css) => { (css.includes('border-radius') ? rounds : files)[name] = [shape, `${size} style="${css}"`]; };
    for (const kind of ['double', 'groove', 'ridge', 'inset', 'outset', 'dashed', 'dotted']) {
      add(kind, `border:12px ${kind} #88f`);
      // The checks in browsers-pictures.mjs have round corners with dashes, which are as in Chromium everywhere.
      if (!/dashed|dotted/.test(kind)) add(kind + ', round', `border:12px ${kind} #88f;border-radius:40px`);
      add(kind + ', all sides', `border:12px ${kind} #a60;transform:scale(.5)`);
    }
    add('without a color', 'color:red;border:13px ridge');
    add('without a color, round', 'color:red;border:13px ridge;border-radius:40px');
    add('dark', 'border:13px inset #111');
    add('each side its own', 'border-width:12px;border-style:double groove solid ridge;border-color:#88f;transform:scale(.5)');
    add('turned', 'border:11px double #a60;transform:rotate(20deg) scale(.7)');
    add('uneven', 'border-style:double;border-width:24px 12px 12px 24px;border-color:#a0f;transform:scale(.5)');
    add('uneven, round', 'border-style:solid;border-width:30px 8px 10px 12px;border-color:#a80 red green blue;border-radius:50px 20px 60px 10px;transform:scale(.5)');
    const said = await allAlike(s, files);
    assert.match(said.double, /: 3 elements (?!.*stay)/);
    const beside = await s.page.context().newPage();
    for (const [name, [inner, attributes]] of Object.entries(rounds)) {
      const markup = `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${inner}</svg>`, wanted = pngLink(await shownInPage(beside, markup)), made = await inStudio(s.page, markup);
      for (const where of ['svg', 'png']) { const count = await different(s.page, wanted, made[where], { isExact: true }); assert.ok(count <= 60, `${name}: ${count} pixels are different in the ${where}. ${made.said}`); }
    }
    await beside.close();
    // Round corners cut off what lies behind them. The checks in browsers-pictures.mjs compare that with a web page.
    const corners = async (inner, css) => { const { said, out } = await compared(s, inner, `${size} style="${css}"`); assert.doesNotMatch(said, /round corners/); return /<clipPath|<rect[^>]* rx=|<path[^>]* C/.test(Buffer.from(out.split(',')[1], 'base64').toString()); };
    for (const [inner, css] of [['<rect width="200" height="200"/>', 'border-radius:50%'], ['<rect width="200" height="2"/>', 'border-radius:40px'], ['<rect x="185" y="185" width="15" height="15"/>', 'border-radius:40px'], ['<rect width="200" height="200"/>', 'border-radius:14px;padding:12px']]) assert.equal(await corners(inner, css), true, css + inner);
    // A drawing that loses nothing at its corners stays as it is.
    for (const [inner, css] of [[shape, 'border-radius:60px'], ['<rect x="45" width="110" height="2"/>', 'border-radius:40px'], ['<rect x="185" y="185" width="15" height="15"/>', 'border-radius:40px 40px 0'], ['<rect width="200" height="200"/>', 'border-radius:12px;padding:12px']]) assert.equal(await corners(inner, css), false, css + inner);
  }),
  {
    tool: 'svg-optimizer',
    name: 'the optimized file and the PNG look like the file, with reused parts of deep files, origins of transforms and circles of reused elements',
    async run({ open }) {
      const session = await open(), page = await session.openTool('svg-optimizer');
      const deep = (inner, count = 61) => '<g>'.repeat(count) + inner + '</g>'.repeat(count), square = '<rect width="60" height="60" fill="red"/>', dot = '<circle cx="180" cy="20" r="15"/>';
      const moved = inner => `<g transform="translate(80)"><g id="s"${inner ? ` ${inner}` : ''}>${square}</g></g>`, turned = 'transform="rotate(45)" transform-origin="70 70"', flag = '<path d="M40 40h60v30z" fill="red"/>';
      const files = {
        'a reused part': moved() + '<use href="#s" y="80"/>' + deep(dot),
        'a reused part with a transform': moved('transform="scale(.5)"') + '<use xlink:href="#s" y="80"/>' + deep(dot),
        'a reused part of a very deep file': moved('transform="scale(.5)"') + '<use href="#s" y="80"/>' + deep(dot, /Chrome/.test(await page.evaluate(() => navigator.userAgent)) ? 2200 : 300),
        'origin of a shape': `<rect x="40" y="40" width="60" height="60" fill="red" ${turned}/>`,
        'origin in percent': '<rect x="40" y="40" width="60" height="60" fill="red" transform="rotate(30)" transform-origin="50% 50%"/>',
        'origin of a group': `<g ${turned}>${flag}</g>`,
        'origin around a moved group': `<g ${turned}><g transform="translate(60)">${flag}</g></g>`,
        'origin in a moved group': `<g transform="translate(60 -30)"><path d="M40 40h60v30z" ${turned}/><path d="M40 90h60v30z" ${turned}/></g>`,
        'the same origin twice': `<g ${turned}><path d="M40 40h60v30z" ${turned}/></g>`,
        'origin in a deep file': deep(`<g transform="translate(60)"><g ${turned}>${flag}</g></g>`),
        'no origin': '<g transform="translate(60)"><path d="M40 40h60v30z" fill="red" transform="rotate(20)"/></g>',
        ...circles,
      };
      for (const [name, inner] of Object.entries(files)) {
        const input = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 200 200" width="200" height="200">${inner}</svg>`;
        const { text } = await session.runTool('svg-optimizer', { input });
        const [png] = (await session.runTool('svg-to-png', { files: { name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(input) } })).files;
        const uri = markup => 'data:image/svg+xml,' + encodeURIComponent(markup);
        const [shown, ...others] = await page.evaluate(async links => {
          const pictures = await Promise.all(links.map(async src => {
            const image = Object.assign(new Image(), { src }), to = Object.assign(document.createElement('canvas'), { width: 200, height: 200 }).getContext('2d');
            await image.decode();
            to.drawImage(image, 0, 0, 200, 200);
            return to.getImageData(0, 0, 200, 200).data;
          }));
          const count = other => { let found = 0; for (let i = 0; i < 160000; i += 4) if ([0, 1, 2, 3].some(k => Math.abs(pictures[0][i + k] - (other?.[i + k] ?? 0)) > 60)) found++; return found; };
          return [count(), count(pictures[1]), count(pictures[2])];
        }, [uri(input), uri(text), 'data:image/png;base64,' + Buffer.from(png.bytes).toString('base64')]);
        assert.ok(shown > 100, name);
        others.forEach((found, i) => assert.ok(found <= 60, `${name}: ${found} of ${shown} pixels are different in the ${['optimized file', 'PNG'][i]}. ${text}`));
      }
      const { text } = await session.runTool('svg-optimizer', { input: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">${files['no origin']}</svg>` });
      assert.doesNotMatch(text, /transform/, 'a plain transform is still worked into the path');
    },
  },
  {
    tool: 'svg-to-png',
    name: 'groups inside each other are merged before Safari leaves them out, and what stays too deep is refused',
    async run({ open }) {
      const nested = (group, count) => ({ name: 'deep.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 60" width="60" height="60">${`<${group}>`.repeat(count)}<rect width="60" height="60" fill="#f00"/>${'</g>'.repeat(count)}</svg>`) });
      for (const isSafari of [false, true]) {
        const session = await open(), page = await session.openTool('svg-to-png');
        if (isSafari) await page.addInitScript(() => { globalThis.GestureEvent = class extends UIEvent {}; });
        await page.reload();
        const isLimited = await page.evaluate(() => 'GestureEvent' in globalThis); // also in Safari itself
        const elements = async (group, count) => {
          await session.runTool('svg-to-png', { files: nested(group, count) });
          return page.evaluate(async count => {
            const text = document.querySelector('#result').textContent, image = document.querySelector('#result img');
            return /levels/.test(text) ? text.match(/This SVG has.*/)[0].trim() : image ? 'drawn' : `nothing for ${count}`;
          }, count);
        };
        for (const count of [600, 4000]) assert.equal(await elements('g', count), 'drawn');
        assert.equal(await elements('g opacity=".999"', 480), 'drawn');
        const deep = await elements('g opacity=".999"', 600);
        if (isLimited) assert.match(deep, /^This SVG has 602 levels of elements inside each other\. Safari leaves out what lies deeper than 512, so it was not opened\. Chrome and Firefox draw up to 2000\./);
        else assert.equal(deep, 'drawn');
      }
    },
  },
];
