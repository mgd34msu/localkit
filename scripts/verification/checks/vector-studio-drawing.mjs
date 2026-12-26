// Vector Studio: drawing, nodes, alignment and undo, with real mouse, touch and keyboard input.
import assert from 'node:assert/strict';
import { near } from '../compare.mjs';
import { onMac, wholePixels } from '../other-browsers.mjs';

const phone = { context: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, plainHttp: true };
const wave = 'M100 300 C100 200 200 200 300 300 C400 400 500 400 500 300';

async function studio(open, options) {
  const session = await open(options), page = await session.openTool('vector-suite');
  page.setDefaultTimeout(30000);
  const stage = page.locator('[data-stage]');
  const cdp = options?.context?.hasTouch ? await page.context().newCDPSession(page) : null;
  const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y]) => ({ x, y })) });
  const s = {
    session, page,
    said: () => page.locator('.vector-studio [role=status]').first().textContent(),
    pick: tool => page.locator(`[data-vector-tool="${tool}"]`).click(),
    menu: action => page.evaluate(action => document.querySelector(`[data-menu-action="${action}"]`).click(), action),
    rows: () => page.locator('[data-el-row]').count(),
    names: () => page.locator('[data-el-name]').evaluateAll(list => list.map(node => node.value)),
    set: (selector, value) => page.locator(selector).evaluate((node, value) => { node.focus(); node.value = value; for (const type of ['input', 'change']) node.dispatchEvent(new Event(type, { bubbles: true })); }, value),
    async board(width, height) {
      await page.locator('[data-create-open]').click();
      await page.locator('[data-create-w]').fill(String(width));
      await page.locator('[data-create-h]').fill(String(height));
      await page.locator('[data-create-go]').click();
      await page.evaluate(() => new Promise(done => setTimeout(done, 120))); // The app scrolls to the top 80 ms after this click.
    },
    async file(inner, box = '800 600') {
      const isNext = await s.rows() > 0;
      await page.locator('[data-open]').setInputFiles({ name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box}">${inner}</svg>`) });
      await page.waitForFunction(() => /^Imported/.test(document.querySelector('.vector-studio [role=status]').textContent));
      // The row with the project before comes a moment later. It stands above the artboard and moves that down.
      if (isNext) await page.locator('.earlier-projects').waitFor({ timeout: 5000 }).catch(() => {});
    },
    // The lines of the exported SVG, one for each element
    async svg() {
      await page.evaluate(() => { document.querySelector('[data-export-link]').innerHTML = ''; document.querySelector('[data-export-svg]').click(); });
      await page.waitForSelector('[data-export-link] a', { state: 'attached' });
      const text = await page.evaluate(async () => (await fetch(document.querySelector('[data-export-link] a').href)).text());
      return text.split('\n').slice(1, -1).filter(Boolean);
    },
    // Where a place on the artboard is on the screen, in whole pixels, which are what a mouse reports
    async at(...places) {
      await stage.scrollIntoViewIfNeeded();
      const box = await stage.boundingBox(), [w, h] = await page.evaluate(() => ['w', 'h'].map(key => Number(document.querySelector(`[data-board-${key}]`).value)));
      const whole = wholePixels ? Math.round : (value) => value;
      return places.map(([x, y]) => [whole(box.x + x / w * box.width), whole(box.y + y / h * box.height)]);
    },
    async click(...places) { for (const at of await s.at(...places)) await page.mouse.click(...at); },
    async drag(...places) {
      const [from, ...rest] = await s.at(...places), last = rest.at(-1);
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move((from[0] + last[0]) / 2, (from[1] + last[1]) / 2);
      for (const at of rest) await page.mouse.move(...at);
      await page.mouse.up();
    },
    async finger(from, to, end = 'touchEnd') {
      const [a, b] = await s.at(from, to);
      await touch('touchStart', a);
      if (to !== from) for (let i = 1; i <= 6; i++) await touch('touchMove', [0, 1].map(k => a[k] + (b[k] - a[k]) * i / 6));
      await touch(end);
    },
    async key(key) { await page.keyboard.press(key); },
  };
  return s;
}
const numbers = line => (line.match(/ (?:d|points|x|cx|x1)="([^"]*)"/)?.[1] ?? '').match(/-?[\d.]+/g)?.map(Number) ?? [];
const pathOf = line => line.match(/ (?:d|points)="([^"]*)"/)?.[1];
const letters = line => pathOf(line).replace(/[^A-Z]/g, '');
const close = (line, expected, by, what) => { const seen = numbers(line); assert.equal(seen.length, expected.length, `${what}: ${line}`); expected.forEach((value, i) => near(seen[i], value, by, `${what}, number ${i + 1} of ${pathOf(line)}`)); };
const vector = (name, run, options) => ({
  tool: 'vector-suite', name, timeout: 120000,
  async run({ open }) {
    const s = await studio(open, options);
    await run(s);
    assert.deepEqual(s.session.log.filter(line => /pageerror/.test(line)), []);
  },
});

export const checks = [
  vector('LK-097 the Pen makes corners with clicks and curves with drags, and closes on its first point', async s => {
    // At whole pixels a place on the artboard is up to a pixel away from the wanted one.
    const exact = wholePixels ? 2.2 : 1.2;
    await s.pick('pen');
    await s.click([150, 400]);
    await s.drag([300, 200], [400, 200]);
    await s.drag([500, 400], [500, 500]);
    await s.key('Enter');
    let [line] = await s.svg();
    assert.equal(letters(line), 'MCC');
    // The handles beside a point lie opposite each other. The next curve leaves in the direction of the drag.
    close(line, [150, 400, 150, 400, 200, 200, 300, 200, 400, 200, 500, 300, 500, 400], exact, 'open path');
    assert.equal(await s.page.locator('[data-vector-tool=select]').getAttribute('aria-pressed'), 'true');
    await s.menu('del');
    await s.pick('pen');
    await s.drag([100, 100], [200, 100]);
    await s.click([400, 300]);
    await s.click([100, 300]);
    await s.click([100, 100]);
    [line] = await s.svg();
    assert.equal(letters(line), 'MCLCZ');
    close(line, [100, 100, 200, 100, 400, 300, 400, 300, 100, 300, 100, 300, 0, 100, 100, 100], exact, 'closed path');
    await s.menu('del');
    // The press that closes a path can be a drag too. The curve that is there already keeps its direction.
    await s.pick('pen');
    await s.drag([100, 100], [200, 100]);
    await s.click([400, 300], [100, 300]);
    await s.drag([100, 100], [100, 50]);
    [line] = await s.svg();
    close(line, [100, 100, 200, 100, 400, 300, 400, 300, 100, 300, 100, 300, 100, 150, 100, 100], exact, 'path closed with a drag');
    assert.equal(await s.rows(), 1);
    await s.menu('undo');
    assert.equal(letters((await s.svg())[0]), 'MCL', 'closing is one step');
    await s.pick('pen');
    await s.click([600, 100], [700, 100], [700, 200]);
    await s.key('Escape');
    assert.equal(pathOf((await s.svg())[1]).replace(/\.\d+/g, '').split(' ').length, 6);
    assert.equal(await s.page.locator('[data-vector-tool=select]').getAttribute('aria-pressed'), 'true', 'Escape ends the path');
  }),
  vector('LK-097 LK-430 points lie where they were pressed, on small and large artboards and at every zoom', async s => {
    for (const [w, h] of [[24, 24], [800, 600], [2480, 3508]]) for (const zoom of ['fit', .6, 1.5]) {
      await s.board(w, h);
      const fit = Number(await s.page.locator('[data-zoom-slider]').inputValue());
      if (zoom !== 'fit') await s.set('[data-zoom-slider]', String(Math.round(fit * zoom)));
      await s.pick('pen');
      // Five places in the part of the artboard that is in view
      const { box, view } = await s.page.evaluate(() => {
        const wrap = document.querySelector('[data-stage-wrap]'), stage = document.querySelector('[data-stage]');
        wrap.scrollIntoView({ block: 'center', behavior: 'instant' });
        const a = wrap.getBoundingClientRect(), b = stage.getBoundingClientRect(), left = Math.max(a.left, b.left, 0), top = Math.max(a.top, b.top, 0);
        return { box: [b.left, b.top, b.width, b.height], view: [left, top, Math.min(a.right, b.right) - left, Math.min(a.bottom, b.bottom, innerHeight) - top] };
      });
      const places = [[.3, .3], [.7, .4], [.75, .5], [.4, .7], [.5, .8]].map(([x, y]) => [Math.round(view[0] + x * view[2]), Math.round(view[1] + y * view[3])]);
      const unit = w / box[2], [a, b, c, d, e] = places.map(([x, y]) => [(x - box[0]) * unit, (y - box[1]) * h / box[3]]);
      await s.page.mouse.click(...places[0]);
      for (const [from, to] of [[1, 2], [3, 4]]) { await s.page.mouse.move(...places[from]); await s.page.mouse.down(); await s.page.mouse.move(...places[to]); await s.page.mouse.up(); }
      await s.key('Enter');
      const back = ([x, y], [p, q]) => [2 * x - p, 2 * y - q];
      close((await s.svg())[0], [...a, ...a, ...back(b, c), ...b, ...c, ...back(d, e), ...d], Math.max(unit * .1, .002), `${w}×${h} at ${zoom}`);
    }
  }),
  vector('LK-430 what is drawn lies under the pointer up to the edge of the artboard', async s => {
    for (const [w, h] of [[800, 600], [3000, 310]]) {
      await s.board(w, h);
      await s.set('[data-fill]', '#ff0000');
      await s.set('[data-stroke-w]', '0');
      await s.pick('rect');
      const area = [[w * .02, h * .1], [w * .97, h * .9]], stage = await s.page.locator('[data-stage]').evaluate(node => { node.scrollIntoView({ block: 'nearest' }); const { x, y } = node.getBoundingClientRect(); return [x, y]; });
      const [[left, top], [right, bottom]] = (await s.at(...area)).map(place => place.map((value, i) => value - stage[i]));
      await s.drag(...area);
      await s.key('v');
      const { box, seen } = await s.page.locator('[data-stage]').evaluate(async stage => {
        const picture = stage.getContext('2d').getImageData(0, 0, stage.width, stage.height), isRed = (x, y) => picture.data[(y * stage.width + x) * 4] > 128 && picture.data[(y * stage.width + x) * 4 + 1] < 60;
        const middle = [stage.width >> 1, stage.height >> 1], xs = [...Array(stage.width).keys()].filter(x => isRed(x, middle[1])), ys = [...Array(stage.height).keys()].filter(y => isRed(middle[0], y));
        const { width, height } = stage.getBoundingClientRect(), style = getComputedStyle(stage);
        return { box: [stage.width, stage.height, width, height, parseFloat(style.borderLeftWidth)], seen: [xs[0], xs.at(-1) + 1, ys[0], ys.at(-1) + 1] };
      });
      const [cw, ch, width, height, border] = box, onScreen = [seen[0] * (width - border * 2) / cw + border, seen[1] * (width - border * 2) / cw + border, seen[2] * (height - border * 2) / ch + border, seen[3] * (height - border * 2) / ch + border];
      [left, right, top, bottom].forEach((value, i) => near(onScreen[i], value, .8, `side ${i} at ${w}×${h}`));
      const [line] = await s.svg();
      near(Number(line.match(/ width="([^"]*)"/)[1]), w * .95, w / width, 'width');
    }
  }),
  vector('LK-427 a finger draws, curves and moves points, and the page stays where it is', async s => {
    await s.pick('rect');
    await s.at([0, 0]);
    const before = await s.page.evaluate(() => scrollY);
    await s.finger([200, 150], [600, 450]);
    assert.equal(await s.rows(), 1);
    await s.finger([100, 500], [300, 100], 'touchCancel');
    assert.deepEqual((await s.svg()).map(line => line.slice(0, 5)), ['<rect', '<rect']);
    close((await s.svg())[0], [200], 3, 'left side');
    assert.match((await s.svg())[0], / width="(39\d|40\d)[."]/);
    assert.equal(await s.rows(), 2, 'a touch that the system ends leaves a shape that the list shows');
    await s.menu('undo');
    await s.pick('pen');
    await s.finger([100, 100], [100, 100]);
    await s.finger([400, 100], [500, 200]);
    await s.finger([400, 500], [400, 500]);
    await s.finger([100, 100], [100, 100]);
    const line = (await s.svg())[1];
    assert.equal(letters(line), 'MCCZ');
    close(line, [100, 100, 100, 100, 300, 0, 400, 100, 500, 200, 400, 500, 400, 500], 6, 'pen path');
    await s.pick('nodes');
    await s.finger([400, 500], [300, 400]);
    close((await s.svg())[1], [100, 100, 100, 100, 300, 0, 400, 100, 500, 200, 300, 400, 300, 400], 8, 'moved point');
    assert.equal(await s.page.evaluate(() => scrollY), before, 'the page did not scroll');
    // The Hand tool leaves scrolling to the browser.
    await s.pick('hand');
    await s.at([0, 0]);
    const from = await s.page.evaluate(() => scrollY);
    await s.finger([400, 550], [400, 50]);
    await s.page.waitForFunction(from => scrollY > from, from);
  }, phone),
  vector('LK-428 text ends at the edge it is aligned to', async s => {
    for (const [word, font] of [['MMMM', 'sans-serif'], ['illi', 'serif'], ['jagfy', 'monospace']]) {
      await s.pick('text');
      await s.page.locator('[data-text-value]').fill(word);
      await s.page.locator('[data-text-font]').selectOption(font);
      await s.click([200, 200]);
      // What is painted, as distances from the four sides of the artboard
      const painted = () => s.page.evaluate(async ([word, font]) => {
        const stage = document.querySelector('[data-stage]'), context = document.createElement('canvas').getContext('2d');
        document.querySelector('[data-export-link]').innerHTML = '';
        document.querySelector('[data-export-svg]').click();
        while (!document.querySelector('[data-export-link] a')) await new Promise(done => setTimeout(done, 20));
        const text = new DOMParser().parseFromString(await (await fetch(document.querySelector('[data-export-link] a').href)).text(), 'image/svg+xml').querySelector('text');
        context.font = `700 48px ${font}`;
        const x = Number(text.getAttribute('x')), y = Number(text.getAttribute('y')), size = context.measureText(word);
        return { left: x, right: 800 - x - size.width, top: y - size.actualBoundingBoxAscent, bottom: 600 - y - size.actualBoundingBoxDescent };
      }, [word, font]);
      const align = async side => { await s.page.locator(`[data-align="${side}"]`).click(); return painted(); };
      near((await align('right')).right, 0, 2, `${word} right`);
      near((await align('left')).left, 0, 2, `${word} left`);
      const middle = await align('center-x');
      near(middle.left, middle.right, 2, `${word} in the middle`);
      assert.ok((await align('bottom')).bottom >= -.01, `${word} at the bottom`);
      assert.ok((await align('top')).top >= -.01, `${word} at the top`);
      await s.menu('del');
    }
  }),
  vector('LK-429 a change of a property is one step, however often the shape was selected', async s => {
    const width = async () => numbers((await s.svg())[0].replace(/ x="[^"]*"/, '').replace(' width=', ' x='))[0];
    await s.pick('rect');
    await s.drag([100, 100], [300, 200]);
    const drawn = await width();
    await s.pick('select');
    for (let i = 0; i < 5; i++) await s.click([200, 150]);
    await s.set('[data-pr-w]', '300');
    await s.set('[data-pr-w]', '350');
    // Moving a slider is one step, and so is typing.
    await s.page.locator('[data-pr-opacity]').evaluate(node => { for (const value of [90, 70, 50]) { node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); } node.dispatchEvent(new Event('change', { bubbles: true })); });
    await s.page.locator('[data-pr-h]').fill('');
    await s.page.locator('[data-pr-h]').pressSequentially('123');
    await s.page.locator('[data-pr-h]').press('Tab');
    const seen = [];
    for (let i = 0; i < 6; i++) { await s.menu('undo'); seen.push([await s.said(), await s.rows() ? await width() : null, /opacity="0.5"/.test((await s.svg())[0])]); }
    assert.deepEqual(seen, [
      ['Undo: Edit properties', 350, true], ['Undo: Edit properties', 350, false], ['Undo: Edit properties', 300, false],
      ['Undo: Edit properties', drawn, false], ['Undo: Draw rectangle', null, false], ['Nothing to undo.', null, false],
    ]);
  }),
  vector('LK-430 distances count in pixels of the screen, for icons and for posters', async s => {
    await s.file('<path d="M1 1h1v1z"/>', '24 24');
    await s.menu('del');
    const corners = [[4, 4], [20, 4], [20, 20], [4, 12], [6, 5]];
    for (const tool of ['pen', 'polygon']) {
      await s.pick(tool);
      await s.click(...corners);
      await s.key('Enter');
      const [line] = await s.svg();
      close(line, corners.flat(), .05, tool);
      await s.menu('del');
    }
    // A shape of more than 70 pixels on the screen stays, one of two pixels does not.
    for (const tool of ['rect', 'ellipse', 'line']) {
      await s.pick(tool);
      await s.drag([10, 10], [12.5, 12.5]);
      assert.equal(await s.rows(), 1, tool);
      await s.menu('del');
      const [[x, y]] = await s.at([5, 5]);
      await s.page.mouse.move(x, y);
      await s.page.mouse.down();
      await s.page.mouse.move(x + 2, y + 2);
      await s.page.mouse.up();
      assert.equal(await s.rows(), 0, tool);
    }
    await s.file('<path d="M500 500L2000 500L2000 2500" fill="none" stroke="#000"/>', '2480 3508');
    await s.pick('nodes');
    const [[x, y]] = await s.at([2000, 500]);
    await s.page.mouse.move(x + 5, y + 5);
    await s.page.mouse.down();
    await s.page.mouse.move(x + 5, y + 60);
    await s.page.mouse.move(x + 5, y + 105);
    await s.page.mouse.up();
    const [, , , moved] = numbers((await s.svg())[0]), box = await s.page.locator('[data-stage]').boundingBox();
    near(moved, 500 + 100 * 3508 / box.height, 5, 'the point went as far as the mouse');
    // The first point closes a shape from 8 pixels away and not from 14.
    await s.menu('del');
    for (const [away, isClosed] of [[14, false], [8, true]]) {
      await s.pick('pen');
      await s.click([500, 500], [2000, 500], [2000, 2000]);
      const [[left, top]] = await s.at([500, 500]);
      await s.page.mouse.click(left - away, top);
      assert.equal(letters((await s.svg())[0]), isClosed ? 'MLLZ' : 'MLLL');
      await s.menu('finish');
      await s.menu('del');
    }
  }),
  vector('LK-431 a click that only selects keeps Redo and is no step', async s => {
    await s.pick('rect');
    await s.drag([100, 100], [300, 200]);
    await s.drag([400, 100], [600, 200]);
    await s.menu('undo');
    await s.pick('select');
    for (let i = 0; i < 3; i++) await s.click([200, 150]);
    // A press that is not quite still, one on nothing, and a drag that ends where it began
    const [[x, y]] = await s.at([200, 150]);
    await s.page.mouse.move(x, y);
    await s.page.mouse.down();
    await s.page.mouse.move(x + 1, y + 1);
    await s.page.mouse.up();
    await s.click([700, 500]);
    await s.drag([200, 150], [250, 180], [200, 150]);
    await s.menu('redo');
    assert.equal(await s.said(), 'Redo: Draw rectangle');
    assert.equal(await s.rows(), 2);
    // Actions that change nothing are no steps either.
    await s.click([200, 150]);
    await s.menu('backward');
    for (const side of ['left', 'left', 'top', 'top']) await s.page.locator(`[data-align="${side}"]`).click();
    await s.page.locator('[data-apply-board]').click();
    await s.pick('nodes');
    await s.pick('rect');
    await s.click([50, 500]);
    const labels = [];
    do { await s.menu('undo'); labels.push(await s.said()); } while (!/^Nothing/.test(labels.at(-1)) && labels.length < 12);
    assert.deepEqual(labels, ['Undo: Align element', 'Undo: Align element', 'Undo: Draw rectangle', 'Undo: Draw rectangle', 'Nothing to undo.']);
  }),
  vector('LK-431 Undo selects what it changes, and one drag is one step', async s => {
    await s.pick('rect');
    await s.drag([100, 100], [300, 200]);
    await s.drag([400, 100], [600, 200]);
    const [first] = await s.svg();
    await s.pick('select');
    await s.drag([200, 150], [210, 300], [260, 400], [200, 350]);
    near(numbers((await s.svg())[0])[0], numbers(first)[0], .01, 'x');
    near(Number(await s.page.locator('[data-pr-y]').inputValue()), 300, 2, 'Properties shows the new place');
    await s.click([500, 150]);
    await s.menu('undo');
    assert.equal((await s.svg())[0], first);
    near(Number(await s.page.locator('[data-pr-x]').inputValue()), 100, 2, 'the rectangle that was moved is selected');
    // Escape takes a drag back that is still going on.
    const [a, b] = await s.at([200, 150], [300, 400]);
    await s.page.mouse.move(...a);
    await s.page.mouse.down();
    await s.page.mouse.move(...b);
    assert.notEqual((await s.svg())[0], first);
    await s.key('Escape');
    assert.equal((await s.svg())[0], first);
    await s.page.mouse.move(...a);
    await s.page.mouse.up();
    await s.menu('redo');
    assert.equal(await s.said(), 'Redo: Move element');
  }),
  vector('LK-432 closing on the first point keeps every corner', async s => {
    const square = [[200, 200], [400, 200], [400, 400], [200, 400]];
    for (const corners of [square.slice(0, 3), square]) for (const tool of ['polygon', 'pen']) {
      await s.pick(tool);
      await s.click(...corners, corners[0]);
      const lines = await s.svg();
      assert.equal(lines.length, 1, `${tool} with ${corners.length} corners`);
      close(lines[0], corners.flat(), 1.2, tool);
      if (tool === 'pen') assert.match(pathOf(lines[0]), /Z$/);
      assert.equal(await s.page.locator('[data-vector-tool=select]').getAttribute('aria-pressed'), 'true');
      await s.menu('del');
    }
  }),
  vector('LK-433 the first point of a path is there once, also in artwork that version 1.1.0 stored', async s => {
    // What 1.1.0 stored: a pen path, the same one closed, an opened square, an opened circle of two curves, a line, and an
    // opened path element without path data
    const style = { type: 'path', fill: '#3b82f6', stroke: '#ffffff', strokeW: 2, opacity: 1 }, p = (x, y, ...c) => ({ x, y, ...c.length ? { c1: { x: c[0], y: c[1] }, c2: { x: c[2], y: c[3] } } : {} });
    const elements = [
      { points: [p(100, 100), p(100, 100), p(200, 100), p(200, 200)], closed: false }, { points: [p(300, 100), p(300, 100), p(400, 100), p(400, 200)], closed: true },
      { points: [p(100, 300), p(200, 300), p(200, 400), p(100, 400), p(100, 300)], closed: true },
      { points: [p(300, 350), p(400, 350, 300, 285, 400, 285), p(300, 350, 400, 415, 300, 415), p(300, 350)], closed: true },
      { points: [p(500, 100), p(600, 100)], closed: false }, { points: [], closed: false },
    ].map((el, i) => ({ ...style, ...el, id: i + 1, name: 'path ' + (i + 1) }));
    await s.page.goto(s.session.origin + '/healthz');
    await s.page.evaluate(state => localStorage.setItem('localkit:autosave-vector', JSON.stringify(state)), { elements, selectedId: 1, board: { w: 800, h: 600 }, boardBg: 'dark' });
    await s.session.openTool('vector-suite');
    await s.page.waitForFunction(() => /^Restored/.test(document.querySelector('.vector-studio [role=status]').textContent));
    assert.deepEqual((await s.svg()).map(pathOf), [
      'M100 100 L200 100 L200 200', 'M300 100 L400 100 L400 200 Z', 'M100 300 L200 300 L200 400 L100 400 Z',
      'M300 350 C300 285 400 285 400 350 C400 415 300 415 300 350 Z', 'M500 100 L600 100', undefined,
    ]);
    // The one without points can be selected in the list, and the Nodes tool leaves it alone.
    await s.page.locator('[data-el-row] .el-kind').first().click();
    assert.equal(await s.page.locator('[data-el-row]').first().getAttribute('class'), 'layer-row is-active');
    await s.pick('nodes');
    await s.click([0, 0], [300, 300]);
    await s.page.locator('[data-stage]').dblclick();
    await s.pick('select');
    assert.equal((await s.svg()).length, 6);
    while (await s.rows()) await s.page.locator('[data-el-del]').first().click();
    await s.pick('pen');
    await s.click([200, 200], [500, 200], [500, 400]);
    await s.key('Enter');
    await s.pick('nodes');
    await s.drag([200, 200], [100, 450]);
    close((await s.svg())[0], [100, 450, 500, 200, 500, 400], 1.2, 'pen path');
    await s.file('<path d="M200 200 L500 200 L500 400 L200 400 Z"/>');
    await s.pick('nodes');
    await s.drag([200, 200], [100, 100]);
    close((await s.svg())[0], [100, 100, 500, 200, 500, 400, 200, 400], 1.2, 'opened path');
  }),
  vector('LK-434 a point takes its own handles along when it is moved, and leaves the others when it is deleted', async s => {
    await s.file(`<path d="${wave}" fill="none" stroke="#000"/>`);
    await s.pick('nodes');
    await s.drag([300, 300], [300, 350]);
    close((await s.svg())[0], [100, 300, 100, 200, 200, 250, 300, 350, 400, 450, 500, 400, 500, 300], 1.2, 'moved');
    await s.menu('undo');
    assert.equal(pathOf((await s.svg())[0]), wave);
    await s.page.keyboard.down('Alt');
    await s.click([300, 300]);
    await s.page.keyboard.up('Alt');
    assert.equal(pathOf((await s.svg())[0]), 'M100 300 C100 200 500 400 500 300');
    // The lines on the artboard lead from every point to its own handles.
    await s.menu('undo');
    const pink = async ([x, y]) => s.page.locator('[data-stage]').evaluate((stage, [x, y]) => {
      const { data } = stage.getContext('2d').getImageData(Math.round(x / 800 * stage.width) - 2, Math.round(y / 600 * stage.height) - 2, 5, 5);
      for (let i = 0; i < data.length; i += 4) if (data[i] > 90 && data[i + 1] < data[i] * .6) return true;
      return false;
    }, [x, y]);
    assert.deepEqual([await pink([100, 250]), await pink([250, 250]), await pink([350, 350]), await pink([500, 350]), await pink([200, 250])], [true, true, true, true, false]);
  }),
  vector('LK-816 Undo and Redo go on with the shape that is being drawn', async s => {
    for (const tool of ['polygon', 'pen']) {
      await s.pick(tool);
      await s.click([100, 100], [300, 100], [300, 300], [100, 300]);
      await s.key('Control+z');
      await s.click([300, 420], [150, 480], [60, 300]);
      await s.key('Enter');
      let lines = await s.svg();
      assert.equal(lines.length, 1, tool);
      close(lines[0], [100, 100, 300, 100, 300, 300, 300, 420, 150, 480, 60, 300], 1.2, tool);
      await s.menu('del');
      // Back to nothing and forth again
      await s.pick(tool);
      await s.click([100, 100], [300, 100], [300, 300]);
      for (let i = 0; i < 3; i++) await s.key('Control+z');
      assert.deepEqual(await s.svg(), []);
      for (let i = 0; i < 3; i++) await s.key('Control+y');
      await s.click([100, 300]);
      await s.key('Enter');
      lines = await s.svg();
      assert.equal(lines.length, 1);
      close(lines[0], [100, 100, 300, 100, 300, 300, 100, 300], 1.2, `${tool} after Redo`);
      // A new shape is a new one, and undoing it does not go on with the one that was finished.
      await s.pick(tool);
      await s.click([500, 100], [600, 100]);
      for (let i = 0; i < 3; i++) await s.key('Control+z');
      await s.click([500, 300], [600, 300], [600, 400]);
      await s.key('Enter');
      lines = await s.svg();
      assert.equal(lines.length, 2);
      close(lines[1], [500, 300, 600, 300, 600, 400], 1.2, `${tool} beside a finished one`);
      while (await s.rows()) await s.page.locator('[data-el-del]').first().click();
    }
    // The direction in which a curve goes on comes back as well.
    await s.pick('pen');
    await s.drag([100, 300], [100, 200]);
    await s.click([300, 300]);
    await s.key('Control+z');
    await s.click([400, 300]);
    await s.key('Enter');
    close((await s.svg())[0], [100, 300, 100, 200, 400, 300, 400, 300], 1.2, 'curve after Undo');
  }),
  vector('LK-816 a shape that was only begun leaves nothing behind', async s => {
    await s.pick('rect');
    await s.drag([500, 400], [700, 500]);
    for (const [tool, places] of [['pen', [[100, 100]]], ['polygon', [[100, 100]]], ['polygon', [[100, 100], [300, 100]]]]) {
      await s.pick(tool);
      await s.click(...places);
      assert.equal((await s.svg()).length, 1, 'an exported file does not have it');
      await s.page.waitForFunction(() => JSON.parse(localStorage.getItem('localkit:autosave-vector') ?? 'null')?.elements.length === 1);
      await s.key('v');
      assert.equal(await s.rows(), 1);
    }
    await s.menu('undo');
    assert.deepEqual([await s.said(), await s.rows()], ['Undo: Draw rectangle', 0]);
    await s.menu('redo');
    assert.equal(await s.rows(), 1);
  }),
  vector('LK-816 Redo brings a shape back that was undone to its first point before the tool changed', async s => {
    const corners = [[100, 100], [300, 100], [300, 300], [100, 300]];
    for (const [tool, back, end] of [['pen', 3, 'v'], ['pen', 3, 'Escape'], ['pen', 4, 'v'], ['polygon', 2, 'Enter'], ['polygon', 3, 'v'], ['polygon', 4, 'v']]) {
      const what = `${tool}, ${back} steps back, ${end}`;
      await s.pick(tool);
      await s.click(...corners);
      for (let i = 0; i < back; i++) await s.key('Control+z');
      await s.key(end);
      assert.deepEqual([await s.rows(), await s.svg()], [0, []], what);
      // A click on the artboard changes nothing, so the steps stay.
      await s.pick('select');
      await s.click([600, 500]);
      for (let i = 0; i < 4; i++) await s.key('Control+y');
      assert.equal(await s.said(), 'Nothing to redo.', what);
      const lines = await s.svg();
      assert.equal(lines.length, 1, what);
      close(lines[0], corners.flat(), 1.2, what);
      await s.menu('del');
    }
  }),
  vector('LK-816 Undo and Redo name only steps that change something', async s => {
    for (const [tool, places] of [['polygon', [[100, 100], [300, 100]]], ['pen', [[100, 100]]]]) {
      await s.pick(tool);
      await s.click(...places);
      await s.key('v');
      for (const [action, said] of [['undo', 'Nothing to undo.'], ['redo', 'Nothing to redo.'], ['redo', 'Nothing to redo.']]) {
        await s.menu(action);
        assert.deepEqual([await s.said(), await s.rows()], [said, 0], tool);
      }
    }
    await s.pick('rect');
    await s.drag([400, 100], [600, 200]);
    await s.pick('polygon');
    await s.click([100, 100], [300, 100]);
    await s.key('v');
    await s.click([500, 150]);
    await s.menu('redo');
    assert.deepEqual([await s.said(), await s.page.locator('.layer-row.is-active').count()], ['Nothing to redo.', 1], 'what is selected stays selected');
    const seen = [];
    for (const action of ['undo', 'undo', 'redo', 'redo']) { await s.menu(action); seen.push([await s.said(), await s.rows()]); }
    assert.deepEqual(seen, [['Undo: Draw rectangle', 0], ['Nothing to undo.', 0], ['Redo: Draw rectangle', 1], ['Nothing to redo.', 1]]);
    // Deleting needs a selection that is really there.
    await s.click([500, 150]);
    await s.key('Delete');
    assert.equal(await s.rows(), 0);
  }),
  vector('LK-818 No fill and No stroke give the color from before back', async s => {
    const paint = async () => { const [line] = await s.svg(); return ['fill', 'stroke', 'stroke-width'].map(name => line.match(new RegExp(` ${name}="([^"]*)"`))?.[1] ?? 'none'); };
    const flip = key => s.page.locator(`[data-pr-no-${key}]`).evaluate(node => node.click());
    for (const [fill, stroke] of [['currentColor', 'none'], ['none', 'currentColor'], ['#ff8800', 'currentColor']]) {
      await s.file(`<path d="M100 100 L300 100 L300 300" fill="${fill}" stroke="${stroke}" stroke-width="4"/><rect x="500" y="100" width="50" height="50"/>`);
      const before = await paint();
      assert.deepEqual(before.slice(0, 2), [fill, stroke]);
      for (const [i, key] of ['fill', 'stroke'].entries()) {
        if ([fill, stroke][i] === 'none') continue;
        await flip(key);
        assert.equal((await paint())[i], 'none', `No ${key}`);
        // Also after something else was selected in between
        for (const row of [0, 1]) await s.page.locator('[data-el-row] .el-kind').nth(row).click();
        await flip(key);
        assert.deepEqual(await paint(), before, `${key} ${fill} ${stroke}`);
      }
    }
    // A width turns the outline on again in its own color, and a chosen color counts more than the one from before.
    await flip('stroke');
    await s.set('[data-pr-sw]', '6');
    assert.deepEqual(await paint(), ['#ff8800', 'currentColor', '6']);
    await flip('stroke');
    await s.set('[data-pr-stroke]', '#112233');
    await flip('stroke');
    await flip('stroke');
    assert.deepEqual(await paint(), ['#ff8800', '#112233', '6']);
  }),
  vector('LK-818 every control that is shown has an effect', async s => {
    const labels = async box => (await s.page.locator(`${box} label:visible`).allTextContents()).map(text => text.trim().split('\n')[0].replace(/ \d.*/, ''));
    await s.pick('line');
    assert.deepEqual((await labels('[data-opt-vector=style]')), ['Color', 'Stroke width']);
    await s.drag([100, 100], [300, 200]);
    const look = async () => s.page.locator('[data-stage]').evaluate(stage => stage.toDataURL());
    // Changes every control of Fill and Stroke that Properties shows and looks at the artboard after each.
    const tryAll = async (what, expected) => {
      const shown = (await labels('[data-props]')).filter(name => /fill|stroke|color/i.test(name));
      assert.deepEqual(shown, expected, what);
      for (const [selector, value] of [['[data-pr-fill]', '#00ff00'], ['[data-pr-stroke]', '#ff0000'], ['[data-pr-sw]', '9']]) {
        if (!await s.page.locator(selector).count()) continue;
        const before = await look();
        await s.set(selector, value);
        assert.notEqual(await look(), before, `${what}: ${selector} changes nothing`);
      }
    };
    await tryAll('line', ['Color', 'No color', 'Stroke width']);
    assert.match((await s.svg())[0], /stroke="#ff0000" stroke-width="9"/);
    await s.pick('text');
    await s.click([100, 400]);
    await tryAll('text', ['Fill', 'No fill', 'Stroke', 'No stroke', 'Stroke width']);
    assert.match((await s.svg())[1], /fill="#00ff00" stroke="#ff0000" stroke-width="9"/);
    await s.file('<rect x="100" y="100" width="300" height="200" fill="#123"/>');
    await s.set('[data-pr-sw]', '8');
    assert.match((await s.svg())[0], /stroke="#000000" stroke-width="8"/, 'a width turns the outline on');
    assert.equal(await s.page.locator('[data-pr-no-stroke]').isChecked(), false);
    await s.pick('rect');
    assert.deepEqual((await labels('[data-opt-vector=style]')), ['Fill', 'Stroke', 'Stroke width']);
  }),
  vector('LK-820 Backspace and Delete outside the Studio leave the selected element alone', async s => {
    await s.pick('rect');
    await s.drag([100, 100], [300, 200]);
    for (const place of ['a.skip', 'nav a[href]', 'header a[href], header button']) {
      await s.page.locator(place).first().focus();
      // The WebKit of Playwright on a Mac goes back a page with Backspace. Safari does not.
      for (const key of onMac ? ['Delete'] : ['Backspace', 'Delete']) {
        await s.key(key);
        assert.equal(await s.rows(), 1, `${key} at ${place}`);
      }
    }
    await s.click([200, 150]);
    await s.key('Backspace');
    assert.equal(await s.rows(), 0, 'after a click on the artboard it deletes');
  }),
  vector('LK-097 LK-430 a double-click ends a shape without a second corner, other buttons draw nothing, and Fit sets the slider', async s => {
    for (const tool of ['pen', 'polygon']) {
      await s.pick(tool);
      await s.click([100, 100], [300, 100]);
      const [at] = await s.at([300, 300]);
      await s.page.mouse.dblclick(...at);
      close((await s.svg())[0], [100, 100, 300, 100, 300, 300], 1.2, tool);
      assert.equal(await s.page.locator('[data-vector-tool=select]').getAttribute('aria-pressed'), 'true');
      await s.menu('undo');
      // Two points are no polygon, so all of it goes.
      assert.deepEqual([await s.said(), await s.rows()], tool === 'pen' ? ['Undo: Add path point', 1] : ['Undo: Add polygon point', 0]);
      await s.menu('del');
    }
    await s.pick('rect');
    const [a, b] = await s.at([400, 100], [500, 200]);
    await s.page.mouse.move(...a);
    await s.page.mouse.down({ button: 'right' });
    await s.page.mouse.move(...b);
    await s.page.mouse.up({ button: 'right' });
    assert.deepEqual(await s.svg(), []);
    const width = async () => (await s.page.locator('[data-stage]').boundingBox()).width;
    for (const [w, h] of [[3000, 2000], [24, 24]]) {
      await s.board(w, h);
      const fit = await width();
      await s.page.locator('[data-zoom-slider]').focus();
      await s.key('ArrowRight');
      near(await width(), fit, Math.max(w / 50, 2), 'one step of the slider changes the size a little');
    }
    await s.file('<rect x="2" y="2" width="4" height="4"/>', '24 24');
    await s.menu('dup');
    assert.match((await s.svg())[1], /x="4.4" y="4.4"/, 'a copy on a small artboard is close by');
  }),
];
