// Layout, phones, interface size, themes, printing and the visible state of controls, measured on the page.
import assert from 'node:assert/strict';
import { join } from 'node:path';

const phone = { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } };
const small = { viewport: { width: 375, height: 812 }, context: { hasTouch: true, isMobile: true } };
const size = (width, height) => ({ viewport: { width, height } });
const prefer = (values) => ({ init: `location.protocol === 'about:' || localStorage.getItem('localkit:preferences') || localStorage.setItem('localkit:preferences', ${JSON.stringify(JSON.stringify({ theme: 'dark', remember: true, drafts: true, uiScale: '100', motion: 'auto', ...values }))})` });
const box = (page, selector) => page.locator(selector).first().evaluate((node) => { const { left, top, right, bottom, width, height } = node.getBoundingClientRect(); return { left, top, right, bottom, width, height }; });
// The box of something that is redrawn now and then: read once it has a size and stays where it is.
const settled = async (page, selector) => (await page.waitForFunction((selector) => {
  const rect = document.querySelector(selector)?.getBoundingClientRect();
  const { left = 0, top = 0, right = 0, bottom = 0, width = 0, height = 0 } = rect || {};
  const now = [left, top, width, height].join();
  const steady = width > 1 && height > 1 && window.lastPlace === now;
  window.lastPlace = now;
  return steady && { left, top, right, bottom, width, height };
}, selector, { polling: 150 })).jsonValue();
const css = (page, selector, name) => page.locator(selector).first().evaluate((node, name) => getComputedStyle(node)[name], name);
// WCAG contrast of a node's text on the colours painted behind it.
const contrast = (page, selector) => page.locator(selector).first().evaluate((node) => {
  const rgba = (value) => {
    const context = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
  const layers = [];
  for (let at = node; at; at = at.parentElement) {
    layers.push(rgba(getComputedStyle(at).backgroundColor));
    if (layers.at(-1)[3] === 1) break;
  }
  const ground = layers.reverse().reduce((under, top) => over(top, under), [255, 255, 255]);
  const light = (color) => color.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const [a, b] = [light(over(rgba(getComputedStyle(node).color), ground)), light(ground)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
});
// A drag with one finger, sent as real touch input, so that the browser decides whether it scrolls.
async function swipe(session, from, to, steps = 15) {
  const client = await session.context.newCDPSession(session.page);
  const send = (type, touchPoints) => client.send('Input.dispatchTouchEvent', { type, touchPoints });
  await send('touchStart', [from]);
  for (let i = 1; i <= steps; i++) {
    await send('touchMove', [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }]);
    await session.page.waitForTimeout(16);
  }
  await send('touchEnd', []);
  await session.page.waitForTimeout(150);
}
async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}
// Controls that are cut at the right by the window or by a box that cannot be scrolled.
const cut = (page) => page.evaluate(() => {
  const found = [];
  for (const node of document.querySelectorAll('#main :is(button, a, input, select, textarea)')) {
    const own = node.getBoundingClientRect();
    if (own.width < 2 || own.height < 2 || !node.checkVisibility()) continue;
    let edge = innerWidth, scrolls = false;
    for (let at = node.parentElement; at && at !== document.body; at = at.parentElement) {
      const flow = getComputedStyle(at).overflowX;
      if ((flow === 'auto' || flow === 'scroll') && at.scrollWidth > at.clientWidth) { scrolls = true; break; }
      if (flow !== 'visible') edge = Math.min(edge, at.getBoundingClientRect().right);
    }
    if (!scrolls && own.right > edge + 1.5) found.push(`${(node.getAttribute('aria-label') || node.textContent || node.name || node.className).trim().slice(0, 30)} ends at ${Math.round(own.right)}, visible to ${Math.round(edge)}`);
  }
  return found;
});

const studios = ['image-editor', 'gif-editor', 'pdf-suite', 'data-suite', 'video-suite', 'audio-suite', 'text-suite', 'vector-suite', 'document-suite', 'social-suite', 'vault-suite'];
export const checks = [];
const check = (id, tool, name, options, run) => checks.push({ tool, name: `LK-${id} ${name}`, async run({ open, fixtures }) {
  const session = await open(options);
  await run(session.page, session, fixtures);
  assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
} });

// Interface size
for (const [scale, view] of [['125', phone], ['110', phone], ['125', size(1440, 900)], ['110', size(1280, 720)]]) {
  const { width, height } = view.viewport;
  check('337', '', `the whole sidebar can be reached at ${width}x${height} and ${scale} percent`, { ...view, ...prefer({ uiScale: scale }) }, async (page, session) => {
    await session.openTool('word-counter');
    if (width < 951) await page.locator('.menu-toggle').click();
    await page.waitForTimeout(300);
    const sidebar = await box(page, '.sidebar');
    assert.ok(sidebar.top > -1 && sidebar.bottom <= height + 1, JSON.stringify(sidebar));
    await page.locator('.sidebar').evaluate((node) => node.scrollTo(0, node.scrollHeight));
    const link = await box(page, '.sidebar a[href="#/privacy"]');
    assert.ok(link.bottom <= height, `Privacy, the last link, ends at ${link.bottom}`);
    await page.locator('.sidebar a[href="#/settings"]').click();
    await page.waitForFunction(() => location.hash === '#/settings');
    // Changing the size back has to take effect at once.
    await page.locator('[data-preference="uiScale"]').selectOption('100');
    await page.waitForTimeout(200);
    assert.ok(Math.abs((await box(page, '.sidebar')).height - height) <= 1);
  });
}
check('337', 'text-suite', 'side panels, dialogs and previews also stay inside the window at 125 percent', { ...size(1440, 900), ...prefer({ uiScale: '125' }) }, async (page, session) => {
  await session.openTool('text-suite');
  const rail = await box(page, '.text-side');
  assert.ok(rail.height <= 900, `the rail is ${rail.height} high`);
  assert.ok((await box(page, '.widget-panel')).height < 1300);
  await page.keyboard.press('Control+k');
  const search = await box(page, '#search-dialog');
  assert.ok(search.bottom <= 900 && search.right <= 1440, JSON.stringify(search));
});

// Tool pages
for (const [width, scale] of [[320, '100'], [375, '100'], [430, '100'], [700, '100'], [390, '125'], [768, '125']]) {
  check('338', 'word-counter', `tool pages are not wider than a ${width} pixel window at ${scale} percent`, { viewport: { width, height: 800 }, context: { hasTouch: true, isMobile: true }, ...prefer({ uiScale: scale }) }, async (page, session) => {
    for (const id of ['word-counter', 'json-formatter', 'image-convert', 'pdf-split', 'keyboard-tester']) {
      await session.openTool(id);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width, id);
      const title = await box(page, '.tool-heading .page-title');
      assert.ok(title.width >= Math.min(300, (await box(page, '#main')).width - 50), `${id}: the title is ${title.width} wide`);
      assert.deepEqual(await cut(page), [], id);
    }
  });
}
for (const width of [320, 360]) check('338', '', `no page is wider than a ${width} pixel phone at 125 percent`, { viewport: { width, height: 800 }, context: { hasTouch: true, isMobile: true }, ...prefer({ uiScale: '125' }) }, async (page, session) => {
  for (const route of ['', 'browse', 'category/text', 'recipes', 'settings', 'gallery', 'guide', 'whats-new', 'admin', 'privacy', 'favorites', 'recent', 'tool/word-counter']) {
    await page.goto('about:blank');
    await page.goto(`${session.origin}/#/${route}`);
    await page.waitForSelector('#main > *');
    await page.waitForTimeout(150);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width, route || 'home');
  }
  for (const id of ['pdf-suite', 'image-editor', 'text-suite']) {
    await session.openTool(id);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width, id);
    assert.deepEqual(await cut(page), [], id);
  }
});
for (const [width, scale] of [[1440, '100'], [1280, '100'], [1024, '125'], [768, '100']]) check('338', 'json-formatter', `the menus above a tool keep the usual distance to the next button at ${width} pixels and ${scale} percent`, { ...size(width, 900), ...prefer({ uiScale: scale }) }, async (page, session) => {
  await session.openTool('json-formatter');
  const zoom = Number(scale) / 100;
  const gaps = await page.locator('.preset-bar label').evaluateAll((labels) => labels.map((label) => {
    const [menu, next] = [label.querySelector('select').getBoundingClientRect(), label.nextElementSibling.getBoundingClientRect()];
    return { gap: next.left - menu.right, sameRow: next.top < menu.bottom && next.bottom > menu.top };
  }).filter((row) => row.sameRow).map((row) => row.gap));
  assert.ok(gaps.length > 0);
  for (const gap of gaps) assert.ok(Math.abs(gap - 8 * zoom) < 1, JSON.stringify(gaps));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width);
});
for (const [width, scale] of [[320, '100'], [320, '125'], [360, '125'], [390, '100'], [390, '125']]) check('338', '', `text and menus in Settings and the guide are complete at ${width} pixels and ${scale} percent`, { viewport: { width, height: 800 }, context: { hasTouch: true, isMobile: true }, ...prefer({ uiScale: scale }) }, async (page, session) => {
  for (const route of ['settings', 'guide', 'whats-new', 'admin', 'privacy']) {
    await page.goto('about:blank');
    await page.goto(`${session.origin}/#/${route}`);
    await page.waitForSelector('.settings-list section');
    const outside = await page.locator('.settings-list section').evaluateAll((sections) => sections.map((section) => {
      const range = document.createRange();
      range.selectNodeContents(section);
      return [section.querySelector('h2')?.textContent, Math.round(Math.max(...[...range.getClientRects()].map((rect) => rect.right))), Math.round(section.getBoundingClientRect().right)];
    }).filter(([, text, frame]) => text > frame));
    assert.deepEqual(outside, [], route);
  }
  await page.goto(`${session.origin}/#/settings`);
  await page.waitForSelector('[data-preference="motion"]');
  const menus = await page.locator('.settings-list select[data-preference]').evaluateAll((selects) => selects.map((select) => {
    const copy = select.cloneNode(true);
    copy.style.cssText = 'position: absolute; width: auto; max-width: none';
    select.after(copy);
    const needed = copy.offsetWidth;
    copy.remove();
    return { name: select.dataset.preference, shown: select.offsetWidth, needed };
  }));
  assert.ok(menus.length >= 4);
  for (const menu of menus) assert.ok(menu.shown >= menu.needed - 1, JSON.stringify(menu));
});
check('338', 'word-counter', 'the heading keeps the title and the buttons in one row on a desktop', size(1280, 800), async (page, session) => {
  await session.openTool('word-counter');
  const [title, star, bar] = [await box(page, '.tool-heading .page-title'), await box(page, '.tool-heading .favorite'), await box(page, '.preset-bar')];
  assert.ok(star.top < title.bottom && star.left > title.right - 1);
  assert.equal(Math.round(bar.top - title.bottom), 24);
});

// Themes
for (const theme of ['light', 'dark', 'contrast']) {
  check('339', 'text-diff', `added and removed text is readable in the ${theme} theme`, prefer({ theme }), async (page, session) => {
    await session.openTool('text-diff');
    const boxes = page.locator('#tool-form textarea');
    await boxes.nth(0).fill('one\ntwo');
    await boxes.nth(1).fill('one\nthree');
    await page.locator('#run').click();
    await page.waitForSelector('.diff-output .added');
    for (const part of ['added', 'removed']) assert.ok(await contrast(page, `.diff-output .${part}`) >= 4.5, part);
  });
  check('339', '', `small text in the Studios and widgets is readable in the ${theme} theme`, { ...size(1440, 900), ...prefer({ theme }) }, async (page, session) => {
    const read = async (selector, least = 4.5) => { const value = await contrast(page, selector); assert.ok(value >= least, `${selector}: ${value.toFixed(2)}`); };
    await session.openTool('word-counter');
    await read('.nav-link.current small');
    await page.locator('.nav-link:not(.current):has(small)').first().hover();
    await read('.nav-link:hover small');
    await session.openTool('text-suite');
    await read('.gutter');
    await page.locator('[data-create-open]').dispatchEvent('click');
    await read('.create-preset small');
    await session.openTool('document-suite');
    await read('.items-head span');
    await session.openTool('data-suite');
    await read('[data-sheet-close]').catch((error) => { if (!/Timeout/.test(error.message)) throw error; });
    await session.openTool('chord-library');
    await read('.piano-key.active');
    assert.notEqual(await css(page, '.chord-diagram circle[r="9"]', 'fill'), theme === 'light' ? 'rgb(211, 245, 120)' : '');
    await session.openTool('typing-test');
    await page.locator('.typing-passage').evaluate((node) => { node.innerHTML = '<span class="incorrect">x</span>'; });
    await read('.typing-passage .incorrect');
    await session.openTool('image-editor');
    await page.getByRole('button', { name: 'Create new' }).click();
    await read('.create-preset small');
  });
}

// Your Files
for (const [width, scale] of [[375, '100'], [390, '125'], [768, '100'], [1280, '100']]) {
  check('340', '', `every button in Your Files can be reached with long file names at ${width} pixels and ${scale} percent`, { viewport: { width, height: 844 }, context: width < 700 ? { hasTouch: true, isMobile: true } : {}, ...prefer({ uiScale: scale }) }, async (page, session) => {
    await session.openTool('word-counter');
    await page.evaluate(() => {
      const names = ['Screenshot from 2024-11-02 14-33-55-localkit.png', 'a'.repeat(120) + '.png', 'data.json'];
      const files = names.map((name, i) => ({ id: 'f' + i, name, tool: 'image-convert', toolName: 'Image Converter', size: 12345, type: name.endsWith('json') ? 'application/json' : 'image/png', time: 1730551234000 + i }));
      localStorage.setItem('localkit:your-files', JSON.stringify(files));
    });
    await page.goto(session.origin + '/#/gallery');
    await page.reload();
    await page.waitForSelector('.library-row');
    assert.equal(await page.locator('.library-row').count(), 3);
    assert.deepEqual(await cut(page), []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width);
    for (const name of ['Download backup (ZIP)', 'Clear library']) assert.ok((await page.getByRole('button', { name }).boundingBox()).x >= 0);
    const [head, list] = [await box(page, '.settings-list .browse-subhead'), await box(page, '.library-list')];
    assert.ok(list.top >= head.bottom && list.width > head.width - 2, 'the heading is above its list');
  });
}

// Printing
const paper = async (page, session, options) => {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({ data: new Uint8Array(await page.pdf(options)), verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const sheet = await pdf.getPage(i);
    const right = sheet.view[2];
    // Text that ends beyond the edge of the paper is not printed.
    pages.push((await sheet.getTextContent()).items.filter((item) => item.transform[4] + item.width <= right).map((item) => item.str).join(' '));
  }
  return pages;
};
for (const landscape of [false, true]) {
  check('341', 'json-formatter', `a long result is printed completely, ${landscape ? 'landscape' : 'portrait'}`, size(1280, 800), async (page, session) => {
    await session.runTool('json-formatter', { input: JSON.stringify(Object.fromEntries(Array.from({ length: 200 }, (_, i) => ['key' + i, i]))) });
    const pages = await paper(page, session, { format: 'A4', landscape });
    const text = pages.join(' ');
    for (let i = 0; i < 200; i++) assert.ok(text.includes(`"key${i}":`), `key${i} is missing`);
    assert.ok(pages.length <= 8, `${pages.length} pages`);
    for (const label of ['Copy link', 'Pin to home', 'Pop out', 'Favorite', 'Workspace']) assert.ok(!text.includes(label), label);
    await page.emulateMedia({ media: 'print' });
    assert.equal(await css(page, '.text-output', 'backgroundColor'), 'rgb(255, 255, 255)');
    assert.ok(await contrast(page, '.text-output') > 15);
    assert.ok((await box(page, '.output-panel')).width > 1000, 'the result uses the width of the page');
  });
}
check('341', '', 'long tables, comparisons and nested JSON are printed completely and dark on white', size(1280, 800), async (page, session) => {
  const rows = Array.from({ length: 120 }, (_, i) => `row${i},${i}`);
  await session.runTool('csv-studio', { input: 'name,value\n' + rows.join('\n') });
  let text = (await paper(page, session, { format: 'A4' })).join(' ');
  for (let i = 0; i < 120; i++) assert.ok(text.includes('row' + i), 'row' + i);
  // The number of rows is printed only when the filter has left some out.
  await session.runTool('markdown-editor', { input: '| Region | Units |\n| --- | --- |\n| North | 12 |\n| South | 9 |' });
  assert.doesNotMatch((await paper(page, session, { format: 'A4' })).join(' '), /of 2 rows/);
  await page.locator('#result [data-table-filter]').fill('South');
  await page.waitForFunction(() => document.querySelector('#result [data-table-count]').textContent === '1 of 2 rows');
  text = (await paper(page, session, { format: 'A4' })).join(' ');
  assert.ok(/1 of 2 rows/.test(text) && /South/.test(text) && !/North/.test(text), text);
  await session.runTool('json-viewer', { input: JSON.stringify({ a: { b: { c: { deepest: 'end of the tree' } } } }) });
  text = (await paper(page, session, { format: 'A4' })).join(' ');
  assert.ok(text.includes('end of the tree'), text);
  await page.emulateMedia({ media: 'print' });
  assert.ok(await contrast(page, '.tree b') > 7);
  await page.emulateMedia({ media: null });
  await session.openTool('text-diff');
  await page.locator('#tool-form textarea').nth(0).fill(rows.join('\n'));
  await page.locator('#tool-form textarea').nth(1).fill(rows.join('\n').replace('row5,', 'changed,'));
  await page.locator('#run').click();
  await page.waitForSelector('.diff-output .added');
  text = (await paper(page, session, { format: 'A4' })).join(' ');
  for (let i = 6; i < 120; i++) assert.ok(text.includes('row' + i), 'row' + i);
  // The pale labels of a chart in the dark theme have to be dark on paper.
  await page.emulateMedia({ media: null });
  await session.runTool('csv-chart', { input: 'name,value\na,3\nb,5\nc,2' });
  await page.emulateMedia({ media: 'print' });
  const picture = (await page.locator('canvas.chart').screenshot()).toString('base64');
  const darkest = await page.evaluate(async (picture) => {
    const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + picture)).blob());
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: 40 });
    canvas.getContext('2d').drawImage(image, 0, 0);
    const { data } = canvas.getContext('2d').getImageData(0, 5, image.width, 30);
    let low = 255;
    for (let i = 0; i < data.length; i += 4) low = Math.min(low, Math.max(data[i], data[i + 1], data[i + 2]));
    return low;
  }, picture);
  assert.ok(darkest < 90, `the darkest part of the chart's title is ${darkest}`);
});
const columns = (count, cell = (i) => `Value${i}x`) => `| ${Array.from({ length: count }, (_, i) => 'Head ' + i).join(' | ')} |\n|${'---|'.repeat(count)}\n| ${Array.from({ length: count }, (_, i) => cell(i)).join(' | ')} |\n\n`;
for (const landscape of [false, true]) {
  check('341', 'markdown-preview', `a rendered document with long code lines and wide tables is printed completely, ${landscape ? 'landscape' : 'portrait'}`, size(1280, 800), async (page, session) => {
    const margin = { top: '10mm', bottom: '10mm', left: '10mm', right: '10mm' };
    const print = async (input) => {
      await session.runTool('markdown-preview', { input });
      return (await paper(page, session, { format: 'A4', landscape, margin })).join(' ').replace(/\s+/g, '');
    };
    const code = 'docker run ' + '-v /srv/data:/data '.repeat(12);
    const address = 'https://example.org/' + 'abcdefghi/'.repeat(24);
    for (const [name, input, count, end] of [
      ['code line', '```\n' + code + 'LASTWORD\n```\n\n' + columns(8), 8, 'LASTWORD'],
      ['code line in a list', '- item\n\n  ```\n  ' + code + 'LASTWORD\n  ```\n\n' + columns(8), 8, 'LASTWORD'],
      ['line that must not wrap', `<p style="white-space:nowrap">${code}LASTWORD</p>\n\n` + columns(8), 8, 'LASTWORD'],
      ['address in a cell', columns(3, (i) => (i === 1 ? address + 'LASTWORD' : `Value${i}x`)), 3, 'LASTWORD'],
      ['14 columns', columns(14), 14, ''],
      ['20 columns', columns(20), 20, ''],
    ]) {
      const text = await print(input);
      assert.ok(text.includes(end), `${name}: the end of the long line is missing`);
      const lost = Array.from({ length: count }, (_, i) => `Value${i}x`).filter((value) => !(text.includes(value) || (input.includes(address) && value === 'Value1x')));
      // With 20 columns even the short words are broken, so that their parts are on several lines.
      if (count < 20) assert.deepEqual(lost, [], name);
      else for (const part of ['19', '18']) assert.ok(text.includes(part), `${name}: ${part} is missing`);
    }
    assert.equal(await page.locator('.breaks-words, .is-measured').count(), 0, 'the screen is as before');
  });
}
for (const theme of ['light', 'dark', 'contrast']) check('341', 'markdown-preview', `coloured and marked text is printed dark on light from the ${theme} theme`, prefer({ theme }), async (page, session) => {
  await session.runTool('markdown-preview', { input: '<span style="color:black">one</span> <span style="color:#b00000">two</span> <span style="background-color:yellow">three</span>' });
  await page.emulateMedia({ media: 'print' });
  for (const i of [1, 2, 3]) {
    const value = await contrast(page, `.shown-document span:nth-of-type(${i})`);
    assert.ok(value >= 6, `span ${i}: ${value.toFixed(2)}`);
  }
});
check('341', 'word-counter', "with two tools on the page, 'Print result' prints the tool it belongs to", size(1280, 800), async (page, session) => {
  await session.openTool('word-counter');
  await page.locator('[data-send-output]').first().selectOption('json-formatter');
  await page.waitForSelector('.second-tool textarea');
  await page.locator('#tool-form textarea').first().fill('first tool');
  await page.locator('#run').first().click();
  await page.locator('.second-tool textarea').first().fill('{"second":"tool"}');
  await page.locator('.second-tool [type=submit]').click();
  await page.waitForSelector('.second-tool .text-output');
  await page.evaluate(() => { window.print = () => { window.prints = (window.prints || 0) + 1; }; });
  const press = async (index) => {
    await page.locator('[data-action="print-result"]').nth(index).click();
    const text = (await paper(page, session, { format: 'A4' })).join(' ');
    await page.evaluate(() => dispatchEvent(new Event('afterprint')));
    return text;
  };
  const second = await press(1);
  assert.ok(second.includes('"second"') && !second.includes('Word Counter'), second);
  const first = await press(0);
  assert.ok(first.includes('Word Counter') && !first.includes('"second"'), first);
  assert.equal(await page.evaluate(() => window.prints), 2);
});

// Pressed buttons
const look = (page, selector) => page.locator(selector).first().evaluate((node) => { const s = getComputedStyle(node); return `${s.backgroundColor} ${s.color}`; });
check('342', 'image-editor', 'Image Editor shows the selected tool and no other', size(1440, 900), async (page, session) => {
  await session.openTool('image-editor');
  const looks = () => page.locator('.editor-toolbar [data-tool]').evaluateAll((nodes) => nodes.map((node) => [node.dataset.tool, node.getAttribute('aria-pressed') === 'true', getComputedStyle(node).backgroundColor]));
  for (const tool of ['brush', 'move', 'hand', 'transform']) {
    await page.locator(`.editor-toolbar [data-tool="${tool}"]`).click();
    await page.mouse.move(700, 5);
    await page.waitForTimeout(250);
    const now = await looks();
    const [pressed, others] = [now.filter((row) => row[1]), now.filter((row) => !row[1])];
    assert.deepEqual(pressed.map((row) => row[0]), [tool]);
    const plain = new Set(others.map((row) => row[2]));
    assert.equal(plain.size, 1, JSON.stringify(others));
    assert.ok(!plain.has(pressed[0][2]), 'the pressed button looks like the others');
  }
});
check('342', 'social-suite', 'Social Studio and Text Studio show the chosen tool, alignment and view', size(1440, 900), async (page, session) => {
  await session.openTool('social-suite');
  assert.notEqual(await look(page, '[data-social-tool="select"]'), await look(page, '[data-social-tool="hand"]'));
  assert.notEqual(await look(page, '[data-text-align="center"]'), await look(page, '[data-text-align="left"]'));
  await page.locator('[data-text-align="left"]').click();
  await page.mouse.move(700, 5);
  await page.waitForTimeout(250);
  assert.notEqual(await look(page, '[data-text-align="left"]'), await look(page, '[data-text-align="right"]'));
  assert.equal(await look(page, '[data-text-align="center"]'), await look(page, '[data-text-align="right"]'));
  await session.openTool('text-suite');
  assert.notEqual(await look(page, '[data-mode-edit]'), await look(page, '[data-mode-diff]'));
  await page.locator('[data-mode-diff]').click();
  await page.mouse.move(700, 5);
  await page.waitForTimeout(250);
  assert.notEqual(await look(page, '[data-mode-edit]'), await look(page, '[data-mode-diff]'));
  assert.equal(await look(page, '[data-mode-edit]'), await look(page, '[data-mode-split]'));
  // The main button of the 'New' dialogs was drawn in the browser's grey.
  await page.locator('[data-create-open]').dispatchEvent('click');
  assert.equal(await css(page, '[data-create-go]', 'backgroundColor'), 'rgb(211, 245, 120)');
});

// Text Studio
const long = Array.from({ length: 900 }, (_, i) => (i % 100 === 99 ? `# Heading ${i + 1}` : `line ${i + 1}`)).join('\n');
for (const scale of ['100', '125']) {
  check('343', 'text-suite', `outline, line numbers, split view and typewriter scroll work in a long document at ${scale} percent`, { ...size(1440, 900), ...prefer({ uiScale: scale }) }, async (page, session) => {
    await session.openTool('text-suite');
    const editor = page.locator('[data-editor]');
    await editor.evaluate((node, text) => { node.value = text; node.dispatchEvent(new Event('input', { bubbles: true })); }, long);
    const { full, shown } = await editor.evaluate((node) => ({ full: node.scrollHeight, shown: node.clientHeight }));
    assert.ok(full > shown * 5, `${full} of ${shown}`);
    assert.ok(shown >= 371 && (await box(page, '.editor-with-gutter')).height <= 900);
    await page.locator('[data-outline-line="699"]').click();
    // The browser reports scrolling with the next picture it draws. The line numbers move then.
    await page.waitForFunction(() => {
      const text = document.querySelector('[data-editor]');
      return text.scrollTop > 0 && Math.abs(text.parentElement.querySelector('.gutter').scrollTop - text.scrollTop) < 2;
    }).catch(() => {});
    const place = await editor.evaluate((node) => ({ line: node.scrollTop / parseFloat(getComputedStyle(node).lineHeight), shown: node.clientHeight / parseFloat(getComputedStyle(node).lineHeight), numbers: node.parentElement.querySelector('.gutter').scrollTop - node.scrollTop }));
    assert.ok(place.line < 699 && place.line + place.shown > 700, JSON.stringify(place));
    assert.ok(Math.abs(place.numbers) < 2, 'the line numbers follow the text: ' + place.numbers);
    const seen = await box(page, '[data-editor]');
    assert.ok(seen.top < 900 && seen.bottom > 0);
    await page.locator('[data-typewriter]').check({ force: true });
    await editor.evaluate((node) => { node.focus(); node.setSelectionRange(3000, 3000); });
    await page.keyboard.press('ArrowRight');
    const typed = await editor.evaluate((node) => ({ scroll: node.scrollTop, line: node.value.slice(0, node.selectionStart).split('\n').length * parseFloat(getComputedStyle(node).lineHeight), high: node.clientHeight }));
    assert.ok(typed.line > typed.scroll && typed.line < typed.scroll + typed.high * 0.6, JSON.stringify(typed));
    await page.locator('[data-typewriter]').uncheck({ force: true });
    await page.locator('[data-mode-split]').click();
    // The preview is drawn a moment after the click, and follows the text a moment after it was scrolled.
    const preview = (done) => page.waitForFunction(done).catch(async (error) => {
      throw new Error(`the preview does not follow: ${JSON.stringify(await page.locator('[data-preview-view]').evaluate((node) => ({ at: node.scrollTop, end: node.scrollHeight - node.clientHeight })))}`, { cause: error });
    });
    await preview(() => { const node = document.querySelector('[data-preview-view]'); return node.scrollHeight - node.clientHeight > 100 && node.textContent.includes('Heading 900'); });
    await editor.evaluate((node) => { node.scrollTop = node.scrollHeight; });
    await preview(() => { const node = document.querySelector('[data-preview-view]'); return node.scrollTop > (node.scrollHeight - node.clientHeight) * 0.95; });
    await page.locator('[data-mode-edit]').click();
    await page.locator('[data-line-numbers]').uncheck({ force: true });
    const [text, frame] = [await box(page, '[data-editor]'), await box(page, '.editor-with-gutter')];
    assert.ok(text.width > frame.width - 6, 'without line numbers the text box fills the frame');
  });
}

for (const [width, height] of [[390, 844], [844, 390]]) check('343', 'text-suite', `a heading chosen in the outline is visible below the top bar at ${width}x${height}`, { viewport: { width, height }, context: { hasTouch: true, isMobile: true } }, async (page, session) => {
  await session.openTool('text-suite');
  const editor = page.locator('[data-editor]');
  await editor.evaluate((node, text) => { node.value = text; node.dispatchEvent(new Event('input', { bubbles: true })); }, long);
  for (const line of [99, 699, 899]) {
    const entry = page.locator(`[data-outline-line="${line}"]`);
    await entry.scrollIntoViewIfNeeded();
    await entry.tap();
    await page.waitForTimeout(200);
    const place = await editor.evaluate((node, line) => {
      const high = parseFloat(getComputedStyle(node).lineHeight);
      const top = node.getBoundingClientRect().top + parseFloat(getComputedStyle(node).paddingTop) + line * high - node.scrollTop;
      return { top, bottom: top + high, bar: document.querySelector('.topbar').getBoundingClientRect().bottom };
    }, line);
    assert.ok(place.top >= place.bar && place.bottom <= height, `line ${line + 1}: ${JSON.stringify(place)}`);
  }
});

// PDF Studio with a finger
const pdfPage = async (page, session, fixtures) => {
  await session.openTool('pdf-suite');
  await page.locator('input[type=file][accept*="pdf"]').first().setInputFiles(join(await fixtures(), 'sample.pdf'));
  await page.waitForFunction(() => { const c = document.querySelector('.pdf-studio canvas[data-preview]'); return c?.getBoundingClientRect().width > 100; });
  await page.locator('.pdf-inner').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
};
const watch = (page) => page.evaluate(() => { window.seen = { down: 0, move: 0, cancel: 0, up: 0 }; for (const key of Object.keys(window.seen)) document.addEventListener('pointer' + key, () => { window.seen[key]++; }, true); });
check('344', 'pdf-suite', 'drawing, shapes and crop with a finger are not taken as scrolling', { viewport: { width: 820, height: 1180 }, context: { hasTouch: true } }, async (page, session, fixtures) => {
  await pdfPage(page, session, fixtures);
  await watch(page);
  for (const [tool, count] of [['draw', 1], ['rect', 2], ['highlight', 3], ['ellipse', 4], ['line', 5], ['crop', 6]]) {
    await page.locator(`[data-pdf-tool="${tool}"]`).click();
    await page.locator('.pdf-inner').scrollIntoViewIfNeeded();
    const area = await box(page, '.pdf-inner');
    const top = Math.max(area.top, 80), bottom = Math.min(area.bottom, 1170);
    await page.evaluate(() => { for (const key in window.seen) window.seen[key] = 0; });
    await swipe(session, { x: area.left + 60, y: bottom - 60 }, { x: area.left + 300, y: top + 60 + 40 });
    const seen = await page.evaluate(() => window.seen);
    assert.ok(seen.cancel === 0 && seen.move >= 10, `${tool}: ${JSON.stringify(seen)}`);
    assert.ok(Math.abs((await box(page, '.pdf-inner')).top - area.top) < 3, tool + ': the page stays where it is');
    if (count > 1 && count < 6) assert.equal(await page.locator('.annotation-layer .shape-el').count(), count - 1, tool);
  }
  assert.ok(Number(await page.locator('[data-crop-left]').inputValue()) > 2, 'a crop was made');
});
check('344', 'pdf-suite', 'a finger moves an annotation, and the tools that only tap still let the page scroll', { viewport: { width: 820, height: 700 }, context: { hasTouch: true } }, async (page, session, fixtures) => {
  await pdfPage(page, session, fixtures);
  await page.locator('[data-pdf-tool="text"]').click();
  await page.locator('[data-anno-text]').fill('A note to move');
  await page.locator('.pdf-inner').scrollIntoViewIfNeeded();
  let area = await box(page, '.pdf-inner');
  const start = Math.max(area.top, 80) + 60;
  await page.touchscreen.tap(area.left + 80, start);
  await settled(page, '.anno-text');
  await page.locator('[data-pdf-tool="select"]').click();
  await settled(page, '.anno-text');
  await page.locator('.anno-text').scrollIntoViewIfNeeded();
  const note = await settled(page, '.anno-text');
  await watch(page);
  await swipe(session, { x: note.left + 20, y: note.top + 8 }, { x: note.left + 220, y: note.top + 158 });
  const moved = await settled(page, '.anno-text');
  assert.ok(Math.abs(moved.left - note.left - 200) < 25 && Math.abs(moved.top - note.top - 150) < 25, JSON.stringify([note, moved, await page.evaluate(() => window.seen)]));
  await page.locator('[data-pdf-tool="text"]').click();
  await page.evaluate(() => scrollTo(0, 0));
  area = await box(page, '.pdf-inner');
  const y = Math.min(680, area.bottom - 20);
  if (area.top < 500) {
    await swipe(session, { x: area.left + 100, y }, { x: area.left + 100, y: y - 250 });
    assert.ok(await page.evaluate(() => scrollY + document.querySelector('.pdf-preview-wrap').scrollTop) > 50, 'the page scrolls');
  } else assert.equal(await css(page, '.pdf-inner', 'touchAction'), 'auto');
});

// Document Studio
for (const [view, scale] of [[small, '100'], [phone, '125'], [size(768, 1024), '100'], [size(1101, 800), '100'], [size(1440, 900), '100']]) {
  const { width } = view.viewport;
  check('345', 'document-suite', `line items have a usable description and four reachable buttons at ${width} pixels and ${scale} percent`, { ...view, ...prefer({ uiScale: scale }) }, async (page, session) => {
    await session.openTool('document-suite');
    assert.ok((await box(page, '[data-item-desc]')).width >= 140, 'description');
    assert.deepEqual(await cut(page), []);
    await page.locator('.item-btns').scrollIntoViewIfNeeded();
    const centred = await page.locator('.item-row :is(input, button)').evaluateAll((nodes) => nodes.filter((node) => { const r = node.getBoundingClientRect(); const hit = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)[0]; return !(hit === node || node.contains(hit)) || (node.tagName === 'BUTTON' && document.elementFromPoint(r.right - 2, r.top + r.height / 2) !== node); }).length);
    assert.equal(centred, 0, 'no control covers another');
    await page.locator('[data-item-dup]').click();
    assert.equal(await page.locator('.item-row').count(), 2);
    await page.locator('[data-item-del="1"]').click();
    assert.equal(await page.locator('.item-row').count(), 1);
  });
}

// Side panels
for (const [width, height, scale] of [[1366, 768, '100'], [1440, 900, '100'], [1440, 900, '125']]) {
  check('346', '', `no Studio side panel is cut and the rail scrolls at ${width}x${height} and ${scale} percent`, { ...size(width, height), ...prefer({ uiScale: scale }) }, async (page, session) => {
    for (const id of studios) {
      await session.openTool(id);
      await page.waitForTimeout(200);
      const bad = await page.evaluate(() => {
        const out = [];
        for (const panel of document.querySelectorAll('.widget-panel .dock-panel')) if (panel.checkVisibility() && panel.scrollHeight > panel.clientHeight + 1) out.push(`${panel.querySelector('.dock-title')?.textContent}: ${panel.clientHeight} of ${panel.scrollHeight}`);
        for (const rail of document.querySelectorAll('.widget-panel aside, .widget-panel .editor-side')) {
          if (!rail.checkVisibility() || getComputedStyle(rail).position !== 'sticky') continue;
          rail.scrollTop = 1e6;
          const last = [...rail.children].filter((node) => node.checkVisibility()).at(-1);
          const [inner, outer] = [last.getBoundingClientRect(), rail.getBoundingClientRect()];
          if (inner.bottom > outer.bottom + 1 || outer.height > innerHeight) out.push('rail ends at ' + outer.bottom + ', content at ' + inner.bottom);
        }
        return out;
      });
      assert.deepEqual(bad, [], id);
    }
  });
}

// Switches
check('359', '', 'every switch in PDF Studio and Data Studio is drawn and shows its state', size(1440, 900), async (page, session) => {
  for (const [id, keys] of [['pdf-suite', ['data-shape-fill', 'data-stamp-numbers']], ['data-suite', ['data-replace-col', 'data-pivot-replace', 'data-sql-replace']]]) {
    await session.openTool(id);
    assert.equal(await page.locator('label.switch').evaluateAll((labels) => labels.filter((label) => !label.querySelector('input + span')).length), 0, id);
    for (const key of keys) {
      const states = await page.locator(`[${key}]`).evaluate((input) => {
        const read = () => getComputedStyle(input.nextElementSibling).backgroundColor;
        const first = read();
        input.click();
        const second = read();
        input.click();
        return [first, second, input.closest('label').textContent.trim()];
      });
      assert.notEqual(states[0], states[1], key);
      assert.ok(states[2].length > 5, key);
    }
  }
  await page.locator('[data-data-tool="sql"]').click();
  const knob = await box(page, '[data-sql-replace] + span');
  assert.ok(knob.width >= 40 && knob.height >= 20, JSON.stringify(knob));
});

// Social Studio
for (const width of [390, 800, 900]) {
  check('400', 'social-suite', `the preview uses the width of the page at ${width} pixels and shows the headline`, size(width, 844), async (page, session) => {
    await session.openTool('social-suite');
    await page.waitForTimeout(200);
    const [frame, stage, panel, tools] = [await box(page, '[data-stage-wrap]'), await box(page, '[data-stage]'), await box(page, '.social-inspector'), await box(page, '.social-toolbar')];
    assert.ok(frame.width > width - 60, `the preview is ${frame.width} wide`);
    assert.ok(panel.top >= frame.bottom, 'the settings are below it');
    assert.ok(stage.left >= frame.left && stage.right <= frame.right + 1 && stage.bottom <= frame.bottom + 1, 'all of the design is visible');
    assert.ok(tools.height < 80 && tools.width > width - 60, JSON.stringify(tools));
    // The headline starts at 50% / 82%. Drag it up.
    const at = (x, y) => ({ x: stage.left + stage.width * x, y: stage.top + stage.height * y });
    await page.locator('[data-stage]').scrollIntoViewIfNeeded();
    const shift = (await box(page, '[data-stage]')).top - stage.top;
    const [from, to] = [at(0.5, 0.82), at(0.5, 0.4)].map((p) => ({ x: p.x, y: p.y + shift }));
    await drag(page, from, to);
    const value = Number(await page.locator('[data-text-y]').first().inputValue());
    assert.ok(Math.abs(value - 40) <= 4, `the headline is at ${value}%`);
  });
}

// Boards and keyboards that are wider than a phone
check('495', 'minesweeper', 'every cell can be scrolled into view on a phone', small, async (page, session) => {
  await session.openTool('minesweeper');
  for (const [value, last] of [['9,9,10', 81], ['16,16,40', 256], ['16,30,99', 480]]) {
    await page.locator('[data-diff]').selectOption(value);
    assert.equal(await page.locator('.mine-cell').count(), last);
    const reached = await page.locator('.mine-grid').evaluate((grid) => { grid.scrollLeft = 1e6; const cell = grid.lastElementChild.getBoundingClientRect(); return { cell: cell.right, panel: grid.closest('.widget-panel').getBoundingClientRect().right, page: document.documentElement.scrollWidth }; });
    assert.ok(reached.cell <= reached.panel && reached.page <= 375, JSON.stringify(reached));
  }
  // With a finger, and the board stays where it is after a move.
  await page.locator('[data-diff]').selectOption('16,16,40');
  await page.locator('.mine-grid').evaluate((grid) => { grid.scrollLeft = 0; });
  await page.locator('.mine-cell').nth(20).scrollIntoViewIfNeeded();
  const grid = await box(page, '.mine-grid');
  const y = Math.max(grid.top, 60) + 60;
  await swipe(session, { x: 330, y }, { x: 40, y });
  const scrolled = await page.locator('.mine-grid').evaluate((node) => node.scrollLeft);
  assert.ok(scrolled > 150, `scrolled by ${scrolled}`);
  await page.locator('.mine-cell').nth(15).click();
  assert.ok(await page.locator('.mine-grid').evaluate((node) => node.scrollLeft) > 150);
});
for (const [tool, selector, count] of [['piano-keyboard', '[data-keys]', 13], ['chord-library', '.piano-strip', 24]]) {
  check('495', tool, 'every key can be scrolled into view on a phone and keeps its size on a desktop', small, async (page, session) => {
    await session.openTool(tool);
    const keys = page.locator(`${selector} button`);
    assert.equal(await keys.count(), count);
    const reached = await page.locator(selector).evaluate((strip) => { strip.scrollLeft = 1e6; return { key: strip.lastElementChild.getBoundingClientRect().right, panel: strip.closest('.widget-panel').getBoundingClientRect().right }; });
    assert.ok(reached.key <= reached.panel, JSON.stringify(reached));
    await page.setViewportSize({ width: 1280, height: 800 });
    const strip = await page.locator(selector).evaluate((node) => ({ own: node.scrollWidth, shown: node.clientWidth }));
    assert.ok(strip.own <= strip.shown);
  });
}

// A browser leaves a partly visible cell or key where it is when it gets the focus.
check('495', 'minesweeper', 'with the arrow keys the focused cell and its frame are completely visible', { viewport: { width: 375, height: 812 } }, async (page, session) => {
  await session.openTool('minesweeper');
  const place = () => page.evaluate(() => {
    const [cell, board] = [document.activeElement, document.querySelector('.mine-grid')].map((node) => node.getBoundingClientRect());
    return { index: Number(document.activeElement.dataset.index), left: cell.left - board.left, right: board.right - cell.right, top: cell.top - document.querySelector('.topbar').getBoundingClientRect().bottom, bottom: innerHeight - cell.bottom };
  });
  for (const [value, wide, tall] of [['9,9,10', 9, 9], ['16,16,40', 16, 16], ['16,30,99', 16, 30]]) {
    await page.locator('[data-diff]').selectOption(value);
    await page.locator('.mine-cell').first().focus();
    for (const [key, times, end] of [['ArrowRight', wide - 1, wide - 1], ['ArrowDown', tall - 1, wide * tall - 1], ['ArrowLeft', wide - 1, wide * (tall - 1)], ['ArrowUp', tall - 1, 0]]) {
      for (let i = 0; i < times; i++) {
        await page.keyboard.press(key);
        const now = await place();
        assert.ok(Math.min(now.left, now.right, now.top, now.bottom) >= 3, `${value} ${key} ${i + 1}: ${JSON.stringify(now)}`);
      }
      assert.equal((await place()).index, end);
    }
  }
  // A click opens the cell under the pointer, so the board must not move while the button is down.
  await page.locator('[data-diff]').selectOption('9,9,10');
  await page.locator('.mine-cell').nth(30).focus();
  await page.keyboard.press('ArrowDown');
  await page.locator('.mine-grid').evaluate((grid) => { grid.scrollLeft = 0; });
  const cell = await box(page, '.mine-cell[data-index="17"]');
  await page.mouse.click(cell.left + 3, cell.top + 15);
  assert.ok(await page.locator('.mine-cell[data-index="17"]').evaluate((node) => node.classList.contains('open')));
  assert.equal(await page.locator('.mine-grid').evaluate((grid) => grid.scrollLeft), 0);
});
for (const [tool, selector, count] of [['piano-keyboard', '[data-keys]', 13], ['chord-library', '.piano-strip', 24]]) {
  check('495', tool, 'when tabbing, the focused piano key and its frame are completely visible', { viewport: { width: 375, height: 812 } }, async (page, session) => {
    await session.openTool(tool);
    await page.locator(`${selector} button`).first().focus();
    for (const key of ['Tab', 'Shift+Tab']) for (let i = 1; i < count; i++) {
      await page.keyboard.press(key);
      const room = await page.evaluate((selector) => {
        const [own, strip] = [document.activeElement, document.querySelector(selector)].map((node) => node.getBoundingClientRect());
        return document.activeElement.closest(selector) ? Math.min(own.left - strip.left, strip.right - own.right) : null;
      }, selector);
      assert.ok(room >= 3, `${key} ${i}: ${room}`);
    }
  });
}

// Keyboard and motion
for (const [scale, view] of [['100', size(1280, 800)], ['125', size(1280, 800)], ['100', phone]]) {
  check('766', '', `the focus never hides under the top bar when tabbing back at ${view.viewport.width} pixels and ${scale} percent`, { ...view, ...prefer({ uiScale: scale }) }, async (page, session) => {
    await page.goto(session.origin + '/#/browse');
    await page.waitForSelector('.tool-card');
    await page.locator('.tool-card a').nth(40).focus();
    let hidden = 0;
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Shift+Tab');
      hidden += await page.evaluate(() => { const node = document.activeElement; if (!node.closest('#main')) return 0; const r = node.getBoundingClientRect(); return Number(r.top < document.querySelector('.topbar').getBoundingClientRect().bottom - 1); });
    }
    assert.equal(hidden, 0);
  });
}
check('766', '', 'moving with J and K keeps the marked card below the top bar', size(1280, 800), async (page, session) => {
  await page.goto(session.origin + '/#/browse');
  await page.waitForSelector('.tool-card');
  for (let i = 0; i < 40; i++) await page.keyboard.press('j');
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('k');
    const marked = await page.evaluate(() => document.querySelector('.jk-focus').getBoundingClientRect().top - document.querySelector('.topbar').getBoundingClientRect().bottom);
    assert.ok(marked >= -1, String(marked));
  }
});
check('766', 'word-counter', 'the next tool of a chain is scrolled to just below the top bar', size(1280, 800), async (page, session) => {
  await session.openTool('word-counter');
  await page.locator('[data-send-output]').first().selectOption('json-formatter');
  await page.waitForSelector('.second-tool textarea');
  await page.waitForTimeout(900);
  const gap = (await box(page, '.second-tool')).top - (await box(page, '.topbar')).bottom;
  assert.ok(gap >= 0 && gap < 30, `${gap} pixels below the bar`);
});
for (const reducedMotion of ['reduce', 'no-preference']) {
  check('767', '', `'Full motion' and 'Reduced' overrule the system, which asks for ${reducedMotion}`, { context: { reducedMotion } }, async (page, session) => {
    await page.goto(session.origin + '/#/settings');
    const seen = {};
    for (const motion of ['auto', 'full', 'reduce']) {
      await page.locator('[data-preference="motion"]').selectOption(motion);
      await page.waitForFunction((motion) => document.documentElement.dataset.motion === motion, motion);
      seen[motion] = parseFloat(await css(page, '#main .button', 'transitionDuration')) > 0;
    }
    assert.deepEqual(seen, { auto: reducedMotion !== 'reduce', full: true, reduce: false });
  });
}

// Menus and toolbars on phones
for (const [view, scale] of [[small, '100'], [phone, '125'], [size(761, 900), '125'], [size(900, 900), '110']]) {
  check('769', '', `every Studio menu opens inside a ${view.viewport.width} pixel window at ${scale} percent`, { ...view, ...prefer({ uiScale: scale }) }, async (page, session) => {
    for (const id of studios) {
      await session.openTool(id);
      const names = page.locator('.editor-menubar .menu > button');
      const total = await names.count();
      for (let i = 0; i < total; i++) {
        await names.nth(i).click();
        const list = page.locator('.menu-list:visible');
        if (!await list.count()) continue;
        const [shown, button] = [await list.first().evaluate((node) => ({ left: node.getBoundingClientRect().left, right: node.getBoundingClientRect().right, top: node.getBoundingClientRect().top, wide: node.scrollWidth - node.clientWidth })), await names.nth(i).boundingBox()];
        assert.ok(shown.left >= 0 && shown.right <= view.viewport.width && shown.wide <= 0, `${id} ${await names.nth(i).textContent()}: ${JSON.stringify(shown)}`);
        assert.ok(shown.top >= button.y + button.height - 2, `${id}: the list does not cover its button`);
        await names.nth(i).click();
      }
    }
  });
}
for (const [width, ids] of [[375, ['image-editor', 'pdf-suite', 'video-suite', 'audio-suite', 'text-suite', 'vector-suite', 'social-suite']], [1050, ['pdf-suite', 'video-suite', 'audio-suite', 'text-suite', 'vector-suite']]]) {
  check('770', '', `the tools form a row across the page at ${width} pixels`, size(width, 850), async (page, session) => {
    for (const id of ids) {
      await session.openTool(id);
      const bar = await page.locator('.editor-toolbar').evaluate((node) => ({ width: node.offsetWidth, room: node.parentElement.clientWidth, height: node.offsetHeight }));
      assert.ok(bar.width >= bar.room - 2 && bar.height <= 125, `${id}: ${JSON.stringify(bar)}`);
    }
  });
}
check('770', '', 'on a desktop the tools stay a narrow block beside the work area', size(1280, 800), async (page, session) => {
  for (const id of ['image-editor', 'pdf-suite', 'video-suite', 'audio-suite', 'text-suite', 'vector-suite', 'social-suite']) {
    await session.openTool(id);
    const bar = await page.locator('.editor-toolbar').evaluate((node) => [node.offsetWidth, getComputedStyle(node).gridTemplateColumns.split(' ').length, getComputedStyle(node).position]);
    assert.deepEqual(bar, [78, 2, 'sticky'], id);
  }
});

// Dialogs
for (const view of [size(1440, 900), phone]) {
  const { width, height } = view.viewport;
  check('771', '', `dialogs are centred, as high as their content and inside a ${width}x${height} window`, view, async (page, session) => {
    const centred = async (selector, limit) => {
      const own = await box(page, selector);
      assert.ok(Math.abs(own.left + own.width / 2 - width / 2) < 12 && Math.abs(own.top + own.height / 2 - height / 2) < 12, `${selector} ${JSON.stringify(own)}`);
      assert.ok(own.height <= limit && own.top >= 0 && own.left >= 0 && own.right <= width, `${selector} ${JSON.stringify(own)}`);
      return own;
    };
    const room = width > 1000 ? 460 : height;
    await session.openTool('social-suite');
    await page.locator('.social-center-col [data-create-open]').click();
    await centred('[data-create-backdrop] .create-dialog', room);
    assert.ok((await box(page, '[data-create-name]')).width >= 200, 'the fields are wide enough to read');
    await session.openTool('vault-suite');
    await page.locator('[data-create-open]').first().click();
    await centred('[data-create-backdrop] .create-dialog', room);
    assert.ok((await box(page, '[data-new-master]')).width >= 200);
    await page.locator('[data-new-master]').fill('correct horse battery');
    await page.locator('[data-confirm-master]').fill('correct horse battery');
    await page.locator('.create-dialog [data-create]').click();
    await page.waitForSelector('[data-create-backdrop]', { state: 'hidden' });
    // On a phone the page of Image Editor is much longer than the window and its dialogs opened in the middle of it.
    await session.openTool('image-editor');
    await page.getByRole('button', { name: 'Create new' }).click();
    await page.waitForTimeout(150);
    await centred('.create-panel[aria-label="Create new image"]', height);
  });
}

// Video Studio
const clip = async (page, session) => {
  await session.openTool('video-suite');
  const bytes = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
    const context = canvas.getContext('2d');
    const recorder = new MediaRecorder(canvas.captureStream(15), { mimeType: 'video/webm' });
    const parts = [];
    recorder.ondataavailable = (event) => parts.push(event.data);
    recorder.start(100);
    for (let i = 0; i < 12; i++) { context.fillStyle = `hsl(${i * 30}, 50%, 40%)`; context.fillRect(0, 0, 320, 180); await new Promise((done) => setTimeout(done, 70)); }
    recorder.stop();
    await new Promise((done) => { recorder.onstop = done; });
    return [...new Uint8Array(await new Blob(parts).arrayBuffer())];
  });
  await page.locator('input[type=file][accept*="video"]').first().setInputFiles({ name: 'clip.webm', mimeType: 'video/webm', buffer: Buffer.from(bytes) });
  await page.waitForSelector('.clip-card');
  await page.locator('[data-video-tool="text"]').click();
  await page.locator('[data-overlay-text]').fill('HELLO');
  await page.locator('[data-overlay-text]').dispatchEvent('change');
  await page.waitForSelector('[data-text-marker]:visible');
  await page.locator('[data-preview-wrap]').scrollIntoViewIfNeeded();
};
check('772', 'video-suite', "overlay text is dragged on the preview without 'Place text'", size(1440, 900), async (page, session) => {
  await clip(page, session);
  assert.equal(await page.locator('[data-place-text]').getAttribute('aria-pressed'), 'false');
  const [mark, stage] = [await box(page, '[data-text-marker]'), await box(page, '.video-stage')];
  const from = { x: mark.left + mark.width / 2, y: mark.top + mark.height / 2 };
  await drag(page, from, { x: from.x - stage.width * 0.2, y: from.y - stage.height * 0.3 });
  const now = await box(page, '[data-text-marker]');
  assert.ok(Math.abs(now.left - mark.left + stage.width * 0.2) < 4 && Math.abs(now.top - mark.top + stage.height * 0.3) < 4, JSON.stringify([mark, now]));
});
check('772', 'video-suite', 'overlay text and the crop box follow a finger', { viewport: { width: 820, height: 1180 }, context: { hasTouch: true } }, async (page, session) => {
  await clip(page, session);
  const [mark, stage] = [await box(page, '[data-text-marker]'), await box(page, '.video-stage')];
  const from = { x: mark.left + mark.width / 2, y: mark.top + mark.height / 2 };
  await swipe(session, from, { x: from.x, y: from.y - stage.height * 0.3 });
  const now = await box(page, '[data-text-marker]');
  assert.ok(Math.abs(now.top - mark.top + stage.height * 0.3) < 4, JSON.stringify([mark, now]));
  await page.locator('[data-video-tool="crop"]').click();
  if (await page.locator('[data-crop-mode]').getAttribute('aria-pressed') !== 'true') await page.locator('[data-crop-mode]').click();
  await page.locator('[data-preview-wrap]').scrollIntoViewIfNeeded();
  const area = await box(page, '.video-stage');
  await swipe(session, { x: area.left + area.width * 0.2, y: area.top + area.height * 0.9 }, { x: area.left + area.width * 0.7, y: area.top + area.height * 0.2 });
  const crop = await box(page, '[data-crop-box]');
  assert.ok(crop.height > area.height * 0.6 && crop.width > area.width * 0.4, JSON.stringify(crop));
});

// Vector Studio and Image Editor panels
for (const theme of ['light', 'dark', 'contrast']) {
  check('773', 'vector-suite', `the type of the selected element is readable in the ${theme} theme`, { ...size(1440, 900), ...prefer({ theme }) }, async (page, session) => {
    await session.openTool('vector-suite');
    await page.locator('[data-vector-tool="ellipse"]').click();
    const stage = await box(page, '.vector-studio canvas[data-stage], .vector-studio [data-stage]');
    await drag(page, { x: stage.left + 60, y: stage.top + 60 }, { x: stage.left + 200, y: stage.top + 160 });
    await page.waitForSelector('.layer-row.is-active .el-kind');
    assert.ok(await contrast(page, '.layer-row.is-active .el-kind') >= 4.5);
  });
}
check('774', '', 'paired number fields stand side by side with their labels above them', size(1440, 900), async (page, session) => {
  const pairs = async (least) => {
    const found = await page.evaluate(() => {
      const bad = [];
      let count = 0;
      for (const pair of document.querySelectorAll('.dock-pair')) {
        if (!pair.checkVisibility()) continue;
        count++;
        const edge = pair.closest('.dock-panel').getBoundingClientRect().right;
        const [a, b] = [...pair.children].map((label) => ({ label: label.getBoundingClientRect(), input: label.querySelector('input').getBoundingClientRect(), way: getComputedStyle(label).display }));
        if (a.input.right > b.input.left || a.input.right > b.label.left || b.input.right > edge || a.input.top < a.label.top + 10 || a.input.width < 80) bad.push(JSON.stringify([a, b, edge]));
      }
      return { bad, count };
    });
    assert.deepEqual(found.bad, []);
    assert.ok(found.count >= least, `${found.count} pairs`);
  };
  await session.openTool('vector-suite');
  await page.locator('[data-vector-tool="rect"]').click();
  let stage = await box(page, '.vector-studio [data-stage]');
  await drag(page, { x: stage.left + 60, y: stage.top + 60 }, { x: stage.left + 200, y: stage.top + 160 });
  await page.waitForSelector('.dock-pair:visible');
  await pairs(2);
  await session.openTool('image-editor');
  await page.getByRole('button', { name: 'Create new' }).click();
  await page.locator('.create-panel[aria-label="Create new image"] [data-create-go]').click();
  await page.waitForTimeout(300);
  await page.locator('[data-tool="rect"]').click();
  stage = await box(page, '.pixlr-editor [data-stage]');
  await drag(page, { x: stage.left + 60, y: stage.top + 60 }, { x: stage.left + 200, y: stage.top + 160 });
  await page.waitForSelector('.dock-pair:visible');
  await pairs(1);
  // Size and Color of a text layer fill their columns as X and Y do.
  await page.locator('[data-tool="text"]').click();
  await page.mouse.click(stage.left + 80, stage.top + 80);
  await page.waitForSelector('[data-prop-text-size]:visible');
  await pairs(2);
  const wide = async (name) => (await box(page, `[data-prop-${name}]`)).width;
  for (const name of ['text-size', 'text-color']) assert.ok(Math.abs(await wide(name) - await wide('x')) < 2, `${name} is ${await wide(name)} wide, X ${await wide('x')}`);
});

check('858', 'game-2048', 'the number on every tile has enough contrast', {}, async (page, session) => {
  await session.openTool('game-2048');
  const seen = {};
  for (let i = 0; i < 160; i++) {
    await page.locator(`[data-dir="${['left', 'down', 'right', 'down'][i % 4]}"]`).click();
    if (i % 8 === 7) for (const [value, color, back] of await page.locator('.tile2048').evaluateAll((nodes) => nodes.filter((node) => node.textContent).map((node) => [node.textContent, getComputedStyle(node).color, getComputedStyle(node).backgroundColor]))) seen[value] = [color, back];
  }
  const light = (value) => value.match(/\d+/g).slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  assert.ok(seen[2] && seen[4] && seen[8], Object.keys(seen).join());
  for (const [value, colors] of Object.entries(seen)) { const [a, b] = colors.map(light).sort((x, y) => y - x); assert.ok((a + 0.05) / (b + 0.05) >= 4.5, `${value}: ${colors}`); }
});
