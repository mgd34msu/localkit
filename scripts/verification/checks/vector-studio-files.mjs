// Vector Studio: opened SVG files look on the artboard and in both exports as in the browser, and nothing is lost unsaid.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { engine, inWebKit, onMac, wholePixels } from '../other-browsers.mjs';

const folder = mkdtempSync(join(tmpdir(), 'vector-studio-files-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
const magick = (args, input) => execFileSync('magick', args, { input, maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'] });
const rgba = bytes => magick(['-', '-alpha', 'on', '-colorspace', 'sRGB', '-depth', '8', 'rgba:-'], bytes);
const sizeOf = bytes => magick(['identify', '-format', '%w %h\n', '-'], bytes).toString().trim().split(' ').map(Number);
const drawn = (markup, [width, height]) => rgba(execFileSync('rsvg-convert', ['--unlimited', '-w', String(width), '-h', String(height)], { input: markup, maxBuffer: 1 << 28 }));
// The same by the browser, whose text looks as on the artboard.
const inBrowser = async (page, markup, size) => rgba(Buffer.from(await page.evaluate(async ([markup, width, height]) => {
  const image = new Image(), canvas = Object.assign(document.createElement('canvas'), { width, height });
  image.src = 'data:image/svg+xml,' + encodeURIComponent(markup);
  await image.decode();
  canvas.getContext('2d').drawImage(image, 0, 0, width, height);
  return canvas.toDataURL().split(',')[1];
}, [markup, ...size]), 'base64'));
// How many pixels are clearly different. Transparent pixels are alike, whatever color they hold.
function differing(a, b, by = 60) {
  assert.equal(a.length, b.length, 'the pictures have the same size');
  let count = 0;
  for (let at = 0; at < a.length; at += 4) {
    const over = (data, c) => c === 3 ? data[at + 3] : data[at + c] * data[at + 3] / 255;
    if ([0, 1, 2, 3].some(c => Math.abs(over(a, c) - over(b, c)) > by)) count++;
  }
  return count;
}
const pixel = (bytes, x, y) => { const at = (y * sizeOf(bytes)[0] + x) * 4; return [...rgba(bytes).subarray(at, at + 4)]; };
const near = (actual, expected, by = 6) => assert.ok(actual.every((value, i) => Math.abs(value - expected[i]) <= by), `expected ${expected} but saw ${actual}`);
const svg = (inner, attributes = 'viewBox="0 0 200 200" width="200" height="200"') => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${attributes}>${inner}</svg>`;

async function studio(open, options) {
  const session = await open(options), page = await session.openTool('vector-suite');
  page.setDefaultTimeout(60000);
  return { session, page };
}
const statusOf = page => page.locator('.vector-studio [role=status]').first().textContent();
async function openMarkup(page, markup, name = 'drawing.svg', timeout = 60000) {
  await page.evaluate(() => { document.querySelector('.vector-studio [role=status]').textContent = ''; });
  await page.locator('[data-open]').setInputFiles({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(markup) });
  await page.waitForFunction(() => /^(Imported|Could not)|cannot be opened/.test(document.querySelector('.vector-studio [role=status]').textContent), null, { timeout });
  return statusOf(page);
}
async function exported(page, kind, scale = '2') {
  await page.evaluate(({ kind, scale }) => {
    document.querySelector('[data-export-link]').innerHTML = '';
    document.querySelector('[data-png-scale]').value = scale;
    document.querySelector(`[data-export-${kind}]`).click();
  }, { kind, scale });
  await page.waitForSelector('[data-export-link] a', { state: 'attached' });
  const text = await page.locator('[data-export-link] a').evaluate(async link => {
    const bytes = new Uint8Array(await (await fetch(link.href)).arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
  });
  const bytes = Buffer.from(text, 'base64');
  return kind === 'svg' ? bytes.toString() : bytes;
}
// WebKit smooths edges in four steps only, rsvg-convert in 256. In the mean of four pixels that hardly shows, and every wrong area does.
const means = (data, [width, height]) => {
  const small = Buffer.alloc((width >> 1) * (height >> 1) * 4);
  for (let y = 0, to = 0; y + 1 < height; y += 2) for (let x = 0; x + 1 < width; x += 2, to += 4) {
    const four = [0, 1, width, width + 1].map(by => (y * width + x + by) * 4), alpha = four.reduce((sum, at) => sum + data[at + 3], 0);
    for (let c = 0; c < 3; c++) small[to + c] = alpha && four.reduce((sum, at) => sum + data[at + c] * data[at + 3], 0) / alpha;
    small[to + 3] = alpha / 4;
  }
  return small;
};
// Opens a file and compares both exports with rsvg-convert's drawing of the original.
async function same(page, markup, { allowed = 40, name } = {}) {
  const said = await openMarkup(page, markup, name), png = await exported(page, 'png'), out = await exported(page, 'svg');
  const size = sizeOf(png), original = drawn(markup, size);
  assert.ok(differing(original, original.map(() => 0)) > 100, 'the original shows something');
  const inPng = inWebKit ? differing(means(original, size), means(rgba(png), size)) * 4 : differing(original, rgba(png)), inSvg = differing(original, drawn(out, size));
  assert.ok(inPng <= allowed, `${inPng} pixels of the PNG differ from the original: ${markup.slice(0, 300)}`);
  assert.ok(inSvg <= allowed, `${inSvg} pixels of the SVG differ from the original: ${out.slice(0, 600)}`);
  return { said, png, out };
}
// The same for two pictures of which one may be moved by a pixel: how many pixels have none like them at their place or beside it.
function misplaced(a, b, by, width) {
  const alike = (one, i, other, j) => Math.max(...[0, 1, 2, 3].map((c) => Math.abs(one[i + c] * (c < 3 ? one[i + 3] / 255 : 1) - other[j + c] * (c < 3 ? other[j + 3] / 255 : 1)))) <= by;
  const lost = (one, other) => { let sum = 0; for (let i = 0; i < one.length; i += 4) if (![0, -1, 1].some((y) => [0, -1, 1].some((x) => { const j = i + (y * width + x) * 4; return j >= 0 && j < other.length && alike(one, i, other, j); }))) sum++; return sum; };
  return lost(a, b) + lost(b, a);
}
const pick = (page, tool) => page.locator(`[data-vector-tool="${tool}"]`).click();
async function onStage(page, ...points) {
  await page.locator('[data-stage]').scrollIntoViewIfNeeded();
  const box = await page.locator('[data-stage]').boundingBox();
  const board = await page.evaluate(() => [document.querySelector('[data-board-w]').value, document.querySelector('[data-board-h]').value].map(Number));
  return points.map(([x, y]) => [box.x + x / board[0] * box.width, box.y + y / board[1] * box.height]);
}
async function dragOn(page, from, to) {
  const [a, b] = await onStage(page, from, to);
  await page.mouse.move(...a);
  await page.mouse.down();
  await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  await page.mouse.move(...b);
  await page.mouse.up();
}
const setValue = (page, selector, value) => page.locator(selector).evaluate((node, value) => { node.value = value; for (const type of ['input', 'change']) node.dispatchEvent(new Event(type, { bubbles: true })); }, value);
const menu = (page, action) => page.evaluate(action => document.querySelector(`[data-menu-action="${action}"]`).click(), action);
const rows = page => page.locator('[data-el-row]').count();
const elements = page => page.locator('[data-el-row] .el-kind').allTextContents();
const saidLike = (page, start) => page.waitForFunction(start => document.querySelector('.vector-studio [role=status]').textContent.startsWith(start), start);
// Puts artwork into the storage as a Studio left it, and opens the Studio with it.
async function openStored(session, state) {
  await session.page.goto(session.origin + '/healthz');
  await session.page.evaluate(state => localStorage.setItem('localkit:autosave-vector', JSON.stringify(state)), state);
  await session.openTool('vector-suite');
  await saidLike(session.page, 'Restored');
}
// Files are read in a frame. This holds it back until window.release() is called.
const holdFrames = page => page.addInitScript(() => {
  const { append } = Element.prototype, waiting = new Promise(resolve => { window.release = resolve; });
  Element.prototype.append = function (...nodes) { if (nodes[0]?.localName === 'iframe') waiting.then(() => append.apply(this, nodes)); else append.apply(this, nodes); };
});
const noErrors = session => assert.deepEqual(session.log.filter(line => /pageerror/.test(line)), []);

export const checks = [
  {
    tool: 'vector-suite',
    name: 'LK-093 reads every path command, several parts, holes and compact numbers',
    async run({ open }) {
      const { page } = await studio(open);
      for (const inner of [
        '<path d="m30 30 l120 0 l0 100 l-120 0 z m20 20h30v30h-30z" fill="#048"/>',
        '<path d="M30 30 H150 V130 H30 Z" fill="#c00"/>',
        '<path d="M50 100 A50 50 0 0 1 150 100 Z" fill="#080"/><path d="M20 180a30 15 30 1040-20" fill="none" stroke="#00f" stroke-width="4"/>',
        '<path fill-rule="evenodd" d="M20 20h160v160h-160zM60 60h80v80h-80z" fill="#048"/>',
        '<path d="M20 100Q60 20 100 100T180 100" stroke="#a0a" fill="none" stroke-width="8"/><path d="M20 160C40 120 60 120 80 160S120 200 140 160s30-40 40 0z" fill="#fa0"/>',
        '<path transform="scale(8)" d="M12 2 2 7l10 5 10-5-10-5Zm-.5.5.5-.5.25.25" fill="#333"/><path d="M1.5e2 160l1e1-.5.5+20-20 0" fill="#c0c"/>',
      ]) await same(page, svg(inner));
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-093 a hole stays a hole when a point is moved',
    async run({ open }) {
      const { page } = await studio(open);
      await openMarkup(page, svg('<path fill-rule="evenodd" d="M20 20h160v160h-160zM60 60h80v80h-80z" fill="#0000ff"/>'));
      await pick(page, 'nodes');
      await dragOn(page, [60, 60], [80, 90]);
      const png = await exported(page, 'png', '1');
      near(pixel(png, 110, 115), [0, 0, 0, 0]);
      near(pixel(png, 66, 70), [0, 0, 255, 255]);
      near(pixel(png, 30, 30), [0, 0, 255, 255]);
      assert.ok(differing(rgba(png), drawn(await exported(page, 'svg'), [200, 200])) < 30);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-094 shapes without a fill or an outline stay so on the artboard and in PNG files',
    async run({ open }) {
      const { page } = await studio(open);
      const { png } = await same(page, svg(`<path d="M20 20H180V180H20Z" fill="none" stroke="#f00" stroke-width="8"/><circle cx="100" cy="100" r="20" fill="#0a0" stroke="none" stroke-width="30"/>
        <rect x="40" y="40" width="30" height="30" fill="none" stroke="#00f" stroke-width="4"/><polygon points="140,40 160,40 150,60" fill="none" stroke="#000" stroke-width="2"/><ellipse cx="60" cy="150" rx="20" ry="10" fill="none" stroke="#808" stroke-width="3"/>`));
      near(pixel(png, 200, 60), [0, 0, 0, 0]);
      const inside = await page.locator('[data-stage]').evaluate(stage => { const at = (x, y) => [...stage.getContext('2d').getImageData(Math.round(x * stage.width / 200), Math.round(y * stage.height / 200), 1, 1).data]; return [at(100, 30), at(100, 100)]; });
      assert.ok(Math.min(...inside[0].slice(0, 3)) > 15, `the grid can be seen through the shape, not ${inside[0]}`);
      near(inside[1], [0, 170, 0, 255]);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-095 a circle stays round as a path',
    async run({ open }) {
      const { page } = await studio(open);
      await pick(page, 'ellipse');
      await dragOn(page, [200, 100], [600, 500]);
      const before = rgba(await exported(page, 'png'));
      await menu(page, 'topath');
      assert.deepEqual(await elements(page), ['path']);
      const after = rgba(await exported(page, 'png'));
      assert.ok(differing(before, before.map(() => 0)) > 400000);
      // Four curves are up to a tenth of a pixel off a circle of this size.
      assert.ok(differing(before, after) < 250, `${differing(before, after)} pixels moved`);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-098 keeps colors, lines and opacity from groups, the root element and style rules',
    async run({ open }) {
      const { page } = await studio(open);
      const { out } = await same(page, svg(`<style>.a{fill:#f80}g>.b{stroke:#00f;stroke-width:6px;fill:none}</style><g fill="#0a0" stroke="#f00" stroke-width="6"><rect x="10" y="10" width="50" height="50"/><circle cx="100" cy="35" r="22"/></g>
        <rect class="a" x="140" y="10" width="50" height="50"/><g><path class="b" d="M10 80h60v40"/></g><rect x="90" y="80" width="40" height="40" stroke="#000"/><g opacity=".5"><rect x="140" y="80" width="40" height="40" fill="#00f" fill-opacity=".5"/></g><rect x="10" y="130" width="180" height="60" opacity="0"/><g fill="#a0a" style="fill:#0aa"><rect x="20" y="140" width="50" height="40"/></g>`));
      assert.match(out, /<circle|<ellipse/);
      await same(page, svg('<path d="M12 2 2 7l10 5 10-5-10-5Z"/><path d="m2 17 10 5 10-5"/><circle cx="12" cy="12" r="1"/>', 'viewBox="0 0 24 24" width="200" height="200" fill="none" stroke="#247" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'));
      assert.deepEqual(await elements(page), ['ellipse', 'path', 'path'], 'all of an icon can be edited');
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-098 currentColor stays in the exported SVG until another color is chosen, unless the file says what it is',
    async run({ open }) {
      const { page } = await studio(open);
      const shapes = '<g stroke="currentColor" stroke-width="8"><path d="M20 20H90V60" fill="none"/></g><rect x="110" y="20" width="60" height="40" style="fill:currentcolor" fill-opacity=".5"/><g color="#cc0000"><circle cx="50" cy="120" r="30" fill="currentColor"/></g><rect x="110" y="90" width="60" height="60" fill="#000"/>';
      const { out } = await same(page, svg(shapes));
      assert.match(out, /<path [^>]*fill="none" stroke="currentColor" stroke-width="8"/);
      assert.match(out, /<rect x="110" y="20" [^>]*fill="currentColor" fill-opacity="0.5"/);
      assert.match(out, /<ellipse [^>]*fill="#cc0000"/);
      assert.match(out, /<rect x="110" y="90" [^>]*fill="#000000"/);
      await page.locator('[data-el-row] .el-kind', { hasText: 'path' }).click();
      assert.equal(await page.locator('[data-pr-stroke]').inputValue(), '#000000');
      await setValue(page, '[data-pr-stroke]', '#123456');
      const changed = await exported(page, 'svg');
      assert.match(changed, /<path [^>]*stroke="#123456"/);
      assert.equal(changed.match(/currentColor/g).length, 1);
      for (const [attributes, style] of [['color="#008800"', ''], ['style="color:#008800"', ''], ['', '<style>svg{color:#008800}</style>'], ['', '<style>*{color:#008800}</style>']]) {
        const { out: colored } = await same(page, svg(style + shapes, `viewBox="0 0 200 200" width="200" height="200" ${attributes}`));
        assert.doesNotMatch(colored, /currentColor/, attributes + style);
        assert.match(colored, /<path [^>]*stroke="#008800"/);
      }
      const root = await same(page, svg('<path d="M20 20h90v90z"/><circle cx="150" cy="150" r="20" fill="none" stroke="#c00"/>', 'viewBox="0 0 200 200" width="200" height="200" fill="currentColor"'));
      assert.match(root.out, /<path [^>]*fill="currentColor"/);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-099 puts shapes where their groups and their own transforms put them',
    async run({ open }) {
      const { page } = await studio(open);
      const { out } = await same(page, svg('<g transform="translate(80 90)"><rect width="50" height="40" fill="#c00"/><g transform="scale(.5) translate(-60,20)"><circle r="30"/></g></g><circle transform="translate(120,40)" r="30" fill="#00c"/><g transform="scale(2)"><rect x="5" y="5" width="20" height="10" stroke="#0a0" stroke-width="2"/></g>'));
      assert.match(out, /<rect x="80" y="90" width="50" height="40"/);
      assert.equal((await elements(page)).filter(kind => ['rect', 'ellipse'].includes(kind)).length, 4);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-099 turns the drawing with its root element, and reads relative text sizes, newer colors and shapes that reuse themselves',
    async run({ open }) {
      const { page } = await studio(open);
      await openMarkup(page, svg('<rect x="10" y="10" width="60" height="20" fill="#cc0000"/>', 'viewBox="0 0 200 200" width="200" height="200" transform="rotate(90)"'));
      const turned = await exported(page, 'png', '1');
      near(pixel(turned, 180, 40), [204, 0, 0, 255]);
      near(pixel(turned, 40, 20), [0, 0, 0, 0]);
      await openMarkup(page, svg('<g font-size="3"><text x="2" y="8" font-size="80%">Less</text><g style="font-size:.5em"><text x="2" y="12">Half</text></g></g>', 'viewBox="0 0 24 24" width="240" height="240"'));
      assert.deepEqual([...(await exported(page, 'svg')).matchAll(/<text [^>]*font-size="([^"]+)"/g)].map(match => match[1]), ['2.4', '1.5']);
      await openMarkup(page, svg('<rect width="50" height="50" fill="oklch(60% .2 30)"/><rect x="70" width="50" height="50" fill="transparent" stroke="#c00"/>'));
      const colors = await exported(page, 'svg');
      assert.match(colors, /<rect x="0" y="0" width="50" height="50" fill="#[\da-f]{6}"/);
      assert.match(colors, /<rect x="70" [^>]*fill="none" stroke="#cc0000"/);
      const said = await openMarkup(page, svg('<defs><g id="a"><use href="#b" x="9"/><circle cx="50" cy="50" r="20" fill="#00cc00"/></g><g id="b"><use href="#a" y="9"/><rect x="120" y="120" width="40" height="40"/></g></defs><use href="#a"/>'));
      assert.match(said, /: 2 elements on a 200×200 artboard\.$/);
      assert.match(await openMarkup(page, svg('<g id="a"><use href="#b" x="9"/><circle cx="50" cy="50" r="20"/></g><g id="b"><use href="#a" y="9"/><rect x="120" y="120" width="40" height="40"/></g>')), /: 4 elements on a 200×200 artboard\.$/);
      assert.match(await openMarkup(page, svg('<use id="u" href="#a" x="80"/><g id="a"><rect width="30" height="30"/><use href="#u" y="80"/><circle cx="20" cy="70" r="15"/></g>')), /: 4 elements on a 200×200 artboard\.$/);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-100 keeps reused shapes, pictures, gradients, round corners, open lines, inner drawings and centered text',
    async run({ open }) {
      const { page } = await studio(open);
      const picture = 'data:image/png;base64,' + magick(['-size', '8x8', 'xc:#008080', 'png:-']).toString('base64');
      const { said, out } = await same(page, svg(`<defs><circle id="c" r="20"/><linearGradient id="g"><stop stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient><radialGradient id="r" xlink:href="#g"/></defs>
        <use href="#c" x="30" y="30" fill="#c00"/><use xlink:href="#c" x="80" y="30" fill="#0a0"/><rect x="110" y="10" width="80" height="40" rx="18" fill="url(#g)"/><rect x="10" y="60" width="60" height="40" rx="15" fill="#08c"/>
        <polyline points="80 65 110 95 140 65" fill="none" stroke="#c0c" stroke-width="6"/><image x="150" y="60" width="40" height="40" xlink:href="${picture}"/><svg x="10" y="110" width="40" height="40" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#fa0"/></svg><circle cx="85" cy="130" r="20" fill="url(#r)"/>`));
      assert.match(said, /Imported drawing\.svg: 8 elements on a 200×200 artboard/);
      assert.match(said, /3 parts stay as in the file.*gradients.*pictures/);
      assert.match(out, /<polyline/);
      assert.match(out, /<linearGradient id="g"/);
      assert.equal((out.match(/<ellipse/g) ?? []).length, 3, 'reused shapes and those of an inner drawing can be edited');
      assert.equal(await rows(page), 8);
      const text = await openMarkup(page, svg('<text x="100" y="100" text-anchor="middle" style="font-size:30px;font-family:monospace">Middle</text>'));
      assert.match(text, /1 element/);
      const ink = async bytes => magick(['-', '-format', '%@', 'info:'], bytes).toString().match(/\d+/g).map(Number);
      const [width, , left] = await ink(await exported(page, 'png', '1'));
      assert.ok(Math.abs(left + width / 2 - 100) < 3, `the text is centered at 100, not at ${left + width / 2}`);
      assert.match(await exported(page, 'svg'), /font-size="30"[^>]*font-family="monospace"[^>]*text-anchor="middle"/);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-100 keeps what it cannot edit and says so: clipping, masks, patterns, filters, arrowheads, animations and hidden parts',
    async run({ open }) {
      const { page } = await studio(open);
      const { said } = await same(page, svg(`<clipPath id="d"><circle cx="40" cy="40" r="30"/></clipPath><mask id="m"><rect x="120" y="20" width="30" height="60" fill="#fff"/></mask><pattern id="p" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="5" height="5"/></pattern>
        <marker id="a" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z"/></marker><g clip-path="url(#d)"><rect width="80" height="80" fill="#0a0"/></g><rect mask="url(#m)" x="100" y="20" width="80" height="60" fill="#c00"/>
        <rect x="10" y="100" width="60" height="60" fill="url(#p)"/><path d="M90 110L170 160" stroke="#000" stroke-width="4" marker-end="url(#a)"/><rect x="100" y="150" width="20" height="20" fill="#00c"><animate attributeName="x" from="100" to="160" dur="9s" begin="9s"/></rect><g display="none"><rect id="secret" width="20" height="20"/></g>`), { allowed: 80 });
      for (const word of ['6 elements', 'clipping', 'masks', 'patterns', 'arrowheads']) assert.ok(said.includes(word), `"${word}" is in: ${said}`);
      const out = await exported(page, 'svg');
      assert.match(out, /<animate [^>]*attributeName="x"/);
      assert.match(out, /<g display="none"><rect id="secret"/);
      const blocked = await openMarkup(page, svg('<rect width="50" height="50"/><foreignObject width="90" height="20"><p xmlns="http://www.w3.org/1999/xhtml">Hello</p></foreignObject><image href="https://example.invalid/a.png" width="9" height="9"/>'));
      assert.match(blocked, /1 element .*embedded HTML/);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-101 lines keep their color and their ends',
    async run({ open }) {
      const { page } = await studio(open);
      const { out } = await same(page, svg('<line x1="20" y1="30" x2="170" y2="160" stroke="#cc0000" stroke-width="12"/><line x1="20" y1="160" x2="80" y2="160" stroke="#0000cc" stroke-width="12" stroke-linecap="round"/><line x1="100" y1="20" x2="180" y2="20" stroke="#00aa00" stroke-width=".5"/><line x1="0" y1="190" x2="200" y2="190"/>'));
      assert.match(out, /<line [^>]*stroke="#cc0000" stroke-width="12"\/>/);
      assert.match(out, /<line [^>]*stroke="#0000cc" stroke-width="12" stroke-linecap="round"\/>/);
      assert.match(out, /stroke-width="0.5"/);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-102 shows and exports rotated, scaled and skewed shapes',
    async run({ open }) {
      const { page } = await studio(open);
      const { out } = await same(page, svg('<rect transform="rotate(30 100 60)" x="60" y="40" width="80" height="40" fill="#c00" stroke="#000" stroke-width="4"/><ellipse transform="skewX(20)" cx="60" cy="130" rx="30" ry="15" fill="#00c"/><circle transform="scale(2 1)" cx="75" cy="150" r="15" fill="none" stroke="#0a0" stroke-width="5"/><path transform="matrix(-1 0 0 1 200 0)" d="M20 120h40v40z" fill="#fa0"/>'));
      assert.doesNotMatch(out, /NaN/);
      const kinds = await elements(page);
      assert.equal(kinds.filter(kind => kind === 'path').length, 3, 'turned shapes can be edited as paths');
      const box = async () => (await page.locator('[data-selection-readout]').textContent()).match(/(-?[\d.]+),(-?[\d.]+)/).slice(1).map(Number);
      await page.locator('[data-el-row] .el-kind', { hasText: 'circle' }).click();
      const [x, y] = await box();
      await pick(page, 'select');
      await dragOn(page, [120, 150], [100, 130]);
      const [x2, y2] = await box();
      near([x2, y2], [x - 20, y - 20], 1);
      const moved = await exported(page, 'png', '1');
      assert.ok(differing(rgba(moved), drawn(await exported(page, 'svg'), [200, 200])) < 30);
      assert.equal(pixel(moved, 100, 130)[3], 255, 'the line of the moved shape');
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-435 exports a well-formed file whatever the opened one contains',
    async run({ open }) {
      const { page } = await studio(open);
      const { out } = await same(page, svg(`<linearGradient id="g"><stop stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient><rect id="a&quot;&lt;b" x="20" y="20" width="160" height="60" style='fill:url("#g")'/><rect x="20" y="100" width="90" height="40" style='fill:url("#missing") #0a0'/><title>Tom &amp; "Jerry" &lt;3</title>`));
      writeFileSync(join(folder, 'out.svg'), out);
      execFileSync('xmllint', ['--noout', join(folder, 'out.svg')], { stdio: 'pipe' });
      await openMarkup(page, svg('<text x="20" y="40" font-family=\'"A &amp; B", serif\' fill="#123456">1 &lt; 2 &amp; "3"</text>'));
      writeFileSync(join(folder, 'text.svg'), await exported(page, 'svg'));
      assert.equal(execFileSync('xmllint', ['--xpath', 'string(//*[local-name()="text"])', join(folder, 'text.svg')], { stdio: 'pipe' }).toString().trim(), '1 < 2 & "3"');
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-436 text has the same weight on the artboard, in PNG files and in SVG files',
    async run({ open }) {
      const { page } = await studio(open);
      await pick(page, 'text');
      await setValue(page, '[data-text-value]', 'Banner text');
      const [at] = await onStage(page, [100, 200]);
      await page.mouse.click(...at);
      // Firefox smooths the edges of letters between two pixels a little differently in a drawing. Another weight differs by more than that.
      const by = engine === 'firefox' ? 100 : 60;
      const check = async () => { const png = rgba(await exported(page, 'png')), other = await inBrowser(page, await exported(page, 'svg'), [1600, 1200]); assert.ok(differing(png, png.map(() => 0)) > 2000); assert.ok(differing(png, other, by) < 60, `${differing(png, other, by)} pixels differ`); return png; };
      const bold = await check();
      assert.match(await exported(page, 'svg'), /font-weight="700"/);
      await page.locator('[data-pr-bold]').setChecked(false);
      const plain = await check();
      assert.ok(differing(bold, plain, by) > 500, 'the box in Properties changes the weight');
      // Letters such as these stand closer to a space than others.
      await setValue(page, '[data-pr-text]', 'A Y To V A');
      await check();
      const width = await page.evaluate(() => {
        const drawing = document.body.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg')), text = drawing.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'text'));
        for (const [name, value] of Object.entries({ 'font-size': 48, 'font-family': 'sans-serif', 'font-weight': 400 })) text.setAttribute(name, value);
        text.textContent = 'A Y To V A';
        // WebKit on a Mac gives a length without the kerning that it draws. A canvas knows both.
        const measure = document.createElement('canvas').getContext('2d'), long = () => measure.measureText(text.textContent).width;
        measure.font = '400 48px sans-serif';
        const kerned = long();
        measure.fontKerning = 'none';
        const width = text.getComputedTextLength(), own = Math.abs(width - long()) < .6 && Math.abs(width - kerned) > .6 ? kerned : width;
        drawing.remove();
        return own;
      });
      near([Number((await page.locator('[data-selection-readout]').textContent()).match(/ (\d+)×/)[1])], [width], .6);
      await openMarkup(page, svg('<text x="10" y="50" font-size="30" font-family="sans-serif">Thin</text><text x="10" y="100" font-size="30" font-family="sans-serif" font-weight="bold" font-style="italic">Heavy</text>'));
      const out = await exported(page, 'svg');
      assert.match(out, /font-weight="400"[^>]*>Thin</);
      assert.match(out, /font-weight="700" font-style="italic"[^>]*>Heavy</);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-437 takes the artboard from every way of writing the size',
    async run({ open }) {
      const { page } = await studio(open);
      const shape = '<rect x="10" y="10" width="60" height="40" fill="#c00"/>';
      for (const [attributes, size, scale = 1] of [
        ['viewBox="0,0,120,90" width="240" height="180"', [120, 90], 2], ['viewBox=" 0, 0 , 100 100 " width="100" height="100"', [100, 100]], ['width="200px" height="150px"', [200, 150]],
        ['width="2in" height="1in"', [192, 96]], ['width="200" height="150" viewBox="-30 -20 200 150"', [200, 150]],
      ]) {
        const { said } = await same(page, svg(shape, attributes));
        assert.deepEqual(await page.evaluate(() => [document.querySelector('[data-board-w]').value, document.querySelector('[data-board-h]').value].map(Number)), size, attributes);
        assert.ok(said.includes(`${size.join('×')} artboard`), said);
        assert.deepEqual(sizeOf(await exported(page, 'png', '1')), size.map(side => side * scale), 'a PNG at 1x has the size that the file asks for');
      }
      const out = await exported(page, 'svg');
      assert.match(out, /viewBox="0 0 200 150" width="200" height="150"/);
      await same(page, svg(shape, 'width="100mm" height="50mm" viewBox="0 0 100 50"'));
      const [width, height] = (await exported(page, 'svg')).match(/ width="([\d.]+)" height="([\d.]+)"/).slice(1).map(Number);
      near([width, height], [377.95, 188.98], .02);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-817 opens a path with 60,000 curves, and a file that cannot be read leaves the drawing alone',
    async run({ open }) {
      const { page, session } = await studio(open);
      let d = 'M0 500';
      for (let i = 0; i < 60000; i++) d += `c.01 ${i % 7} .01-${i % 5} .015 ${((i * 7919) % 11) - 5}`;
      assert.match(await openMarkup(page, svg(`<path d="${d}" fill="none" stroke="#048"/>`, 'viewBox="0 0 1000 1000"'), 'coast.svg', 20000), /Imported coast\.svg: 1 element/);
      await pick(page, 'nodes');
      await pick(page, 'select');
      await page.locator('[data-align="left"]').click();
      assert.match(await statusOf(page), /^Aligned/);
      assert.ok((await exported(page, 'svg')).length > 1000000);
      assert.match(await openMarkup(page, svg('<rect id="keep" width="50" height="50"/>')), /1 element/);
      const before = await exported(page, 'svg');
      for (const [name, text] of [['broken.svg', 'this is no drawing'], ['empty.svg', '']]) assert.ok((await openMarkup(page, text, name)).includes(name));
      assert.equal(await exported(page, 'svg'), before);
      assert.deepEqual(session.log.filter(line => /pageerror/.test(line)), []);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-819 a line keeps its color, width and ends as a path',
    async run({ open }) {
      const { page } = await studio(open);
      await setValue(page, '[data-fill]', '#ff0000');
      await setValue(page, '[data-stroke]', '#00ff00');
      await setValue(page, '[data-stroke-w]', '30');
      await pick(page, 'line');
      await dragOn(page, [100, 100], [600, 300]);
      const before = await exported(page, 'png');
      near(pixel(before, 700, 400), [255, 0, 0, 255]);
      await menu(page, 'topath');
      assert.deepEqual(await elements(page), ['path']);
      const after = await exported(page, 'png');
      assert.ok(differing(rgba(before), rgba(after)) < 30, `${differing(rgba(before), rgba(after))} pixels differ`);
      assert.match(await exported(page, 'svg'), /<path [^>]*fill="none" stroke="#ff0000" stroke-width="30" stroke-linecap="round"/);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-100 kept parts survive undo, redo and a reload, and can be moved, copied and removed',
    async run({ open }) {
      const { page, session } = await studio(open, { plainHttp: true });
      const markup = svg('<style>.m{fill:#0a0}.m:hover{fill:#00f}</style><linearGradient id="g"><stop stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient><rect x="10" y="10" width="80" height="40" fill="url(#g)"/><circle class="m" cx="150" cy="40" r="30"/><rect x="10" y="150" width="30" height="30"/>');
      const { png } = await same(page, markup);
      const first = rgba(png);
      // Another file with the same names of definitions.
      await openMarkup(page, svg('<linearGradient id="g"><stop stop-color="#0f0"/></linearGradient><rect x="10" y="10" width="80" height="40" fill="url(#g)"/>'));
      near(pixel(await exported(page, 'png', '1'), 80, 30), [0, 255, 0, 255]);
      await menu(page, 'undo');
      assert.equal(differing(first, rgba(await exported(page, 'png'))), 0);
      await menu(page, 'redo');
      near(pixel(await exported(page, 'png', '1'), 80, 30), [0, 255, 0, 255]);
      await menu(page, 'undo');
      await page.waitForFunction(() => /linearGradient[^]*stop-color[^]*#00f/.test(localStorage.getItem('localkit:autosave-vector') ?? ''));
      await session.openTool('vector-suite');
      await page.waitForFunction(() => /^Restored/.test(document.querySelector('.vector-studio [role=status]').textContent));
      const after = await exported(page, 'png');
      assert.equal(differing(first, rgba(after)), 0);
      assert.ok(differing(drawn(markup, [400, 400]), drawn(await exported(page, 'svg'), [400, 400])) < 40);
      await page.locator('[data-el-row] .el-kind', { hasText: 'rect' }).last().click();
      await setValue(page, '[data-pr-y]', '80');
      await menu(page, 'dup');
      await page.locator('[data-pr-opacity]').fill('50');
      near(pixel(await exported(page, 'png', '1'), 15, 85), [250, 0, 5, 255], 20);
      assert.ok(Math.abs(pixel(await exported(page, 'png', '1'), 100, 130)[3] - 128) < 4, 'the copy is half transparent');
      await menu(page, 'del');
      assert.equal(await rows(page), 3);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-102 artwork that version 1.1.0 stored looks the same, and its turned shapes are back',
    async run({ open }) {
      const session = await open();
      const { page } = session;
      const el = (id, type, rest) => ({ id, name: `${type} ${id}`, type, fill: '#3b82f6', stroke: '#00ff00', strokeW: 6, opacity: 1, ...rest });
      const raw = (id, bbox, rawInner) => ({ id, name: 'rect ' + id, type: 'raw', rawTag: 'rect', rawInner, bbox, opacity: 1 });
      const old = {
        board: { w: 400, h: 300 }, boardBg: 'dark', selectedId: 1, elements: [
          el(1, 'rect', { x: 20, y: 20, w: 80, h: 50 }), el(2, 'ellipse', { x: 120, y: 20, w: 80, h: 50, fill: 'tomato', strokeW: 0 }), el(3, 'line', { x: 20, y: 120, x2: 120, y2: 120, fill: '#ff0000' }),
          el(4, 'polygon', { points: [{ x: 150, y: 100 }, { x: 200, y: 100 }, { x: 175, y: 140 }] }), el(5, 'path', { points: [{ x: 20, y: 200 }, { x: 60, y: 160, c1: { x: 20, y: 160 }, c2: { x: 40, y: 160 } }, { x: 100, y: 200 }], closed: false }),
          el(6, 'text', { str: 'Old', x: 220, y: 260, size: 48, font: 'sans-serif' }),
          raw(7, { x: 260, y: 40, w: 60 }, '<rect xmlns="http://www.w3.org/2000/svg" x="260" y="40" width="60" height="60" fill="#c0c" transform="rotate(45 290 70)"/>'),
          raw(8, { x: 40, y: 230, w: 40 }, '<rect xmlns="http://www.w3.org/2000/svg" x="20" y="230" width="40" height="20" fill="#08c" transform="scale(2 1)"/>'), // It was moved by 20 to the right.
          // A circle as a path without its first point. The next one still has the handles of the curve that led to it.
          el(9, 'path', { closed: true, points: [[360, 260, 390], [330, 230, 330, 260], [360, 200, 330], [390, 230, 390, 200]].map(([x, y, cx, cy = y]) => ({ x, y, c1: { x: cx, y: cy }, c2: { x: cx, y: cy } })) }),
          el(10, 'rect', { x: 340, y: 20, w: 40, h: 40, fill: 'currentColor', strokeW: 0 }),
        ],
      };
      await openStored(session, old);
      assert.equal(await rows(page), 10);
      assert.deepEqual(await page.locator('[data-el-name]').evaluateAll(list => list.map(node => node.value)), old.elements.map(({ name }) => name).reverse());
      const png = await exported(page, 'png', '1'), at = (x, y) => pixel(png, x, y);
      for (const [place, color] of [[[60, 45], [59, 130, 246, 255]], [[20, 45], [0, 255, 0, 255]], [[160, 45], [255, 99, 71, 255]], [[70, 120], [255, 0, 0, 255]], [[175, 110], [59, 130, 246, 255]], [[60, 160], [0, 255, 0, 255]], [[60, 180], [59, 130, 246, 255]], [[290, 32], [204, 0, 204, 255]], [[262, 42], [0, 0, 0, 0]], [[70, 240], [0, 136, 204, 255]], [[135, 240], [0, 136, 204, 255]], [[50, 240], [0, 0, 0, 0]], [[375, 230], [59, 130, 246, 255]], [[345, 215], [59, 130, 246, 255]], [[382, 250], [0, 0, 0, 0]], [[360, 40], [0, 0, 0, 255]]]) near(at(...place), color);
      const out = await exported(page, 'svg');
      assert.match(out, /font-weight="700"[^>]*>Old</);
      assert.match(out, / 390 230 Z"/, 'a straight line closes the path');
      assert.match(out, /<rect x="340" [^>]*fill="currentColor"/);
      noErrors(session);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-102 turned text that version 1.1.0 stored appears where the file has it, or where it was moved to',
    async run({ open }) {
      const session = await open(), { page } = session;
      const text = (attributes, words) => `<text xmlns="http://www.w3.org/2000/svg" ${attributes} fill="#cc0000">${words}</text>`;
      const turned = text('x="60" y="140" font-size="40" font-family="sans-serif" transform="rotate(-20 100 100)"', 'Turned'), middle = text('id="caption" x="100" y="250" font-size="30" font-family="serif" text-anchor="middle" transform="scale(1.5 1)"', 'Wide');
      // Version 1.1.0 stored the box that browsers report in a drawing of one pixel, where the sizes of text are far off.
      const measured = (markup, board) => page.evaluate(([markup, board]) => {
        const small = document.createElement('div');
        small.style.cssText = 'position:absolute;visibility:hidden;width:1px;height:1px;overflow:hidden';
        small.innerHTML = `<svg viewBox="0 0 ${board.w} ${board.h}">${markup}</svg>`;
        document.body.append(small);
        const { x, y, width: w } = small.querySelector('text').getBBox();
        small.remove();
        return { x, y, w };
      }, [markup, board]);
      const stored = async (board, list, now = board) => {
        await page.goto(session.origin + '/healthz');
        const made = [];
        for (const [i, [markup, x, y, opacity]] of list.entries()) {
          const box = await measured(markup, board);
          made.push({ id: i + 1, name: `text ${i + 1}`, type: 'raw', rawTag: 'text', rawInner: markup, bbox: { x: box.x + x, y: box.y + y, w: box.w }, fill: '#000000', stroke: 'none', strokeW: 0, opacity });
        }
        await openStored(session, { board: now, boardBg: 'dark', selectedId: 1, elements: made });
        const out = await exported(page, 'svg'), png = rgba(await exported(page, 'png', '1'));
        const right = await inBrowser(page, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${now.w} ${now.h}" width="${now.w}" height="${now.h}">${list.map(([markup, x, y, opacity]) => `<g transform="translate(${now === board ? `${x} ${y}` : '0 0'})" opacity="${opacity}">${markup}</g>`).join('')}</svg>`, [now.w, now.h]);
        assert.ok(differing(right, right.map(() => 0)) > 500, 'the text can be seen');
        assert.ok(differing(right, png) < 60, `${differing(right, png)} pixels of the PNG differ`);
        assert.ok(differing(right, await inBrowser(page, out, [now.w, now.h])) < 60, 'the exported SVG shows the same');
        assert.doesNotMatch(out, /NaN|kept-by/);
        const ids = out.match(/ id="[^"]*"/g) ?? [];
        assert.ok(ids.every(id => /^ id="caption(-\d+)?"$/.test(id)) && new Set(ids).size === ids.length, `every id is there once: ${ids}`);
        return out;
      };
      assert.match(await stored({ w: 800, h: 600 }, [[turned, 0, 0, 1], [middle, 0, 0, 1], [turned, 212, 112, 1], [middle, 300, 200, .5]]), / id="caption"/);
      await stored({ w: 1920, h: 1080 }, [[turned, 500, 300, 1]]);
      // The artboard has another size than when the file was opened. Then nothing says whether the text was moved.
      await stored({ w: 1200, h: 600 }, [[turned, 0, 0, 1], [middle, 0, 0, 1]], { w: 500, h: 400 });
      noErrors(session);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-102 artwork that version 1.1.0 stored is there at once, and edits stay that are made while its turned shapes are read',
    async run({ open }) {
      const session = await open(), { page } = session;
      const turned = (id, x, color) => ({ id, name: 'rect ' + id, type: 'raw', rawTag: 'rect', rawInner: `<rect xmlns="http://www.w3.org/2000/svg" x="${x}" y="40" width="60" height="60" fill="${color}" transform="rotate(45 ${x + 30} 70)"/>`, bbox: { x, y: 40, w: 60 }, fill: '#000000', stroke: 'none', strokeW: 0, opacity: 1 });
      await holdFrames(page);
      await openStored(session, { board: { w: 400, h: 300 }, boardBg: 'dark', selectedId: 2, elements: [{ id: 1, name: 'rect 1', type: 'rect', x: 20, y: 20, w: 60, h: 60, fill: '#0000ff', stroke: '#ffffff', strokeW: 0, opacity: 1 }, turned(2, 120, '#cc0000'), turned(3, 240, '#00cc00')] });
      const first = 'Restored your autosaved artwork.';
      assert.equal(await statusOf(page), first + ' Reading 2 turned shapes…');
      assert.equal(await rows(page), 3);
      assert.match(await page.locator('[data-props]').textContent(), /still being read/);
      near(await page.locator('[data-stage]').evaluate(stage => [...stage.getContext('2d').getImageData(Math.round(50 / 400 * stage.width), Math.round(50 / 300 * stage.height), 1, 1).data]), [0, 0, 255, 255]);
      await pick(page, 'rect');
      await dragOn(page, [100, 180], [200, 260]);
      assert.equal(await rows(page), 4);
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('localkit:autosave-vector')).elements.length === 4);
      // The page is opened again before the shapes could be read, and one is removed.
      await session.openTool('vector-suite');
      await saidLike(page, first + ' Reading 2 turned shapes…');
      assert.equal(await rows(page), 4);
      await page.locator('[data-el-del="3"]').click();
      await menu(page, 'exp:png');
      await page.evaluate(() => window.release());
      await page.waitForSelector('[data-export-link] a', { state: 'attached' }); // It waits for the shapes.
      const colors = async (...places) => { const png = await exported(page, 'png', '1'); return places.map(place => pixel(png, ...place)); };
      const read = [[204, 0, 0, 255], [0, 0, 0, 0]], drawn = await colors([150, 35], [270, 35], [150, 220]);
      drawn.slice(0, 2).forEach((color, i) => near(color, read[i]));
      assert.equal(drawn[2][3], 255, 'the rectangle that was drawn meanwhile');
      assert.deepEqual(await elements(page), ['rect', 'path', 'rect']);
      await menu(page, 'undo');
      near((await colors([270, 35]))[0], [0, 204, 0, 255]);
      await page.waitForFunction(() => { const { elements } = JSON.parse(localStorage.getItem('localkit:autosave-vector')); return elements.length === 4 && elements.every(el => !el.old && el.type !== 'raw'); });
      await session.openTool('vector-suite');
      await page.waitForFunction(first => document.querySelector('.vector-studio [role=status]').textContent === first, first);
      (await colors([150, 35], [270, 35])).forEach((color, i) => near(color, [[204, 0, 0, 255], [0, 204, 0, 255]][i]));
      noErrors(session);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-817 a shape that is undone, deleted or converted while it is drawn ends the drawing',
    async run({ open }) {
      const { page, session } = await studio(open);
      const inside = async () => (await exported(page, 'svg')).split('\n').slice(1, -1);
      const press = async (from, to) => { const [a, b] = await onStage(page, from, to); await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(...b); };
      const click = async (...places) => { for (const at of await onStage(page, ...places)) await page.mouse.click(...at); };
      for (const [tool, kind] of [['rect', 'rect'], ['ellipse', 'ellipse'], ['line', 'line']]) {
        await pick(page, tool);
        for (const key of ['Control+z', 'Delete']) {
          await press([60, 60], [120, 120]);
          assert.deepEqual((await inside()).length, 1);
          await page.keyboard.press(key);
          await page.mouse.move(...(await onStage(page, [200, 220]))[0]);
          assert.deepEqual(await inside(), [''], `${tool} ${key}`);
          await page.mouse.up();
          await menu(page, key === 'Delete' ? 'undo' : 'redo');
          const [shape, ...others] = await inside();
          assert.equal(others.length, 0);
          assert.ok(shape.startsWith('<' + kind), shape);
          await page.mouse.move(...(await onStage(page, [300, 320]))[0]); // without a button
          assert.deepEqual(await inside(), [shape], `${tool} stays as it was after ${key}`);
          await menu(page, 'undo');
          if (key === 'Delete') assert.deepEqual(await inside(), ['']);
        }
      }
      for (const tool of ['polygon', 'pen']) {
        await pick(page, tool);
        await click([100, 100], [300, 100]);
        await page.keyboard.press('Delete');
        assert.equal(await rows(page), 0);
        await click([400, 100], [500, 100], [500, 200]);
        await page.keyboard.press('Enter');
        const [shape, ...others] = await inside();
        assert.equal(others.length, 0);
        const [, kind, places] = /^<(\w+) (?:d|points)="([^"]+)"/.exec(shape), numbers = places.match(/[\d.]+/g).map(Number);
        assert.equal(kind, tool === 'pen' ? 'path' : 'polygon');
        // At whole pixels a place on the artboard is up to a pixel away from the wanted one.
        near([...numbers.slice(0, 2), ...numbers.slice(-4)], [400, 100, 500, 100, 500, 200], wholePixels ? 1.5 : 0);
        await pick(page, tool);
        await click([100, 300], [200, 300], [200, 400]);
        await menu(page, 'topath');
        await click([400, 300], [500, 300], [500, 400]);
        await page.keyboard.press('Enter');
        assert.equal((await inside()).length, tool === 'pen' ? 2 : 3);
        while (await rows(page)) await page.locator('[data-el-del]').first().click();
      }
      noErrors(session);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-817 a file that is still being read when the Studio is left changes nothing',
    async run({ open }) {
      const session = await open(), { page } = session;
      await holdFrames(page);
      await session.openTool('vector-suite');
      await pick(page, 'rect');
      await dragOn(page, [100, 100], [300, 300]);
      await page.waitForFunction(() => /"Rectangle"/.test(localStorage.getItem('localkit:autosave-vector')));
      const project = () => page.evaluate(() => sessionStorage.getItem('localkit-project:main:vector')), before = await project();
      assert.ok(before);
      await page.locator('[data-open]').setInputFiles({ name: 'late.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg('<circle cx="50" cy="50" r="40"/>')) });
      await saidLike(page, 'Opening late.svg');
      await page.evaluate(() => { location.hash = '#/tool/word-counter'; });
      await page.waitForSelector('.vector-studio', { state: 'detached' });
      // The frame is taken away as soon as the file is read.
      await page.evaluate(async () => {
        const ended = new Promise(resolve => new MutationObserver(list => { if (list.some(({ removedNodes }) => [...removedNodes].some(node => node.localName === 'iframe'))) setTimeout(resolve, 300); }).observe(document.body, { childList: true }));
        window.release();
        await ended;
      });
      assert.equal(await project(), before);
      await page.evaluate(() => { location.hash = '#/tool/vector-suite'; });
      await page.waitForSelector('.vector-studio');
      await saidLike(page, 'Restored');
      assert.deepEqual(await elements(page), ['rect']);
      noErrors(session);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-102 lines, outlines and text that version 1.1.0 stored without a fill stay visible',
    async run({ open }) {
      const session = await open();
      const { page } = session;
      // As version 1.1.0 stored files in which such elements have fill="none". It stored 0 for a missing stroke width.
      const none = { fill: 'none', stroke: 'none', strokeW: 0, opacity: 1 }, line = (y, rest) => ({ type: 'line', x: 20, y, x2: 180, y2: y, ...none, ...rest });
      const box = [{ x: 20, y: 120 }, { x: 60, y: 120 }, { x: 60, y: 160 }, { x: 20, y: 160 }];
      const old = [
        line(20, { stroke: '#FF0000', strokeW: 10 }), line(40, { fill: 'url(#a)', stroke: '#00AA00', strokeW: 8 }), line(60, { stroke: '#0000ff' }), line(80, { stroke: 'url(#a)', strokeW: 6 }), line(100, { fill: 'hsl(120 100% 20%)', stroke: '#ff0000', strokeW: 6 }),
        { type: 'path', points: box, closed: true, ...none, stroke: '#cc0000' }, { type: 'ellipse', x: 80, y: 120, w: 40, h: 40, ...none, fill: 'NONE', stroke: '#0088cc' }, { type: 'rect', x: 140, y: 120, w: 40, h: 40, ...none, stroke: '#cc00cc', strokeW: 6 },
        { type: 'text', str: 'Word', x: 20, y: 240, size: 60, font: 'sans-serif', ...none, stroke: '#cc0000', strokeW: 2 }, { type: 'text', str: 'Area', x: 20, y: 290, size: 40, font: 'sans-serif', ...none, fill: '#00cc00', stroke: '#cc0000', strokeW: 6 },
      ].map((el, i) => ({ ...el, id: i + 1, name: `${el.type} ${i + 1}` }));
      const said = async elements => {
        await page.goto(session.origin + '/healthz');
        await page.evaluate(state => localStorage.setItem('localkit:autosave-vector', JSON.stringify(state)), { elements, selectedId: 1, board: { w: 200, h: 300 }, boardBg: 'dark' });
        await session.openTool('vector-suite');
        await page.waitForFunction(() => /^Restored/.test(document.querySelector('.vector-studio [role=status]').textContent));
        return statusOf(page);
      };
      const count = (bytes, isRight) => { let sum = 0; for (let i = 0; i < bytes.length; i += 4) if (isRight([...bytes.subarray(i, i + 4)])) sum++; return sum; };
      const check = async () => {
        const png = await exported(page, 'png', '1'), out = await exported(page, 'svg');
        for (const [place, color] of [[[100, 20], [255, 0, 0, 255]], [[100, 40], [0, 170, 0, 255]], [[100, 80], [0, 0, 0, 255]], [[100, 100], [0, 102, 0, 255]], [[40, 140], [0, 0, 0, 0]], [[100, 140], [0, 0, 0, 0]], [[160, 140], [0, 0, 0, 0]], [[141, 140], [204, 0, 204, 255]]]) near(pixel(png, ...place), color);
        const rowsOf = (from, to) => rgba(png).subarray(from * 200 * 4, to * 200 * 4);
        assert.ok(count(rowsOf(55, 65), ([r, g, b, a]) => a > 100 && b > 200 && !r && !g) > 200, 'the blue line without a width');
        assert.ok(count(rowsOf(118, 163), ([r, g, b, a]) => a > 100 && r > 150 && b < 20) > 100, 'the outline of the path');
        assert.ok(count(rowsOf(118, 163), ([r, , b, a]) => a > 60 && r < 40 && b > 150) > 60, 'the outline of the circle');
        assert.ok(count(rowsOf(180, 245), ([r, g, , a]) => a > 100 && r > 150 && g < 20) > 400, 'the outlined text');
        assert.equal(count(rowsOf(250, 300), ([r, , , a]) => a > 100 && r > 100), 0, 'filled text gets no outline, as in version 1.1.0');
        // Firefox sets outlined letters up to one pixel lower on a canvas than in a drawing, also on a page without LocalKit.
        const inSvg = (engine === 'firefox' ? misplaced : differing)(rgba(png), await inBrowser(page, out, [200, 300]), engine === 'firefox' ? 100 : 60, 200);
        assert.ok(inSvg < 60, `${inSvg} pixels of the SVG differ from the PNG`);
        return out;
      };
      assert.equal(await said(old), 'Restored your autosaved artwork.');
      const out = await check();
      // An edit stores it in the new way.
      await setValue(page, '[data-el-name="1"]', 'renamed');
      await page.waitForFunction(() => /"version":2.*"renamed"|"renamed".*"version":2/.test(localStorage.getItem('localkit:autosave-vector')));
      await session.openTool('vector-suite');
      await page.waitForFunction(() => /^Restored/.test(document.querySelector('.vector-studio [role=status]').textContent));
      assert.equal(await check(), out);
      // Nothing says how these looked. They were black on the artboard and not visible in the exported SVG.
      assert.equal(await said([{ ...old[7], ...none }, old[0]]), 'Restored your autosaved artwork. 1 element has no fill and no stroke, so it cannot be seen. Version 1.1.0 painted it black.');
      await page.locator('[data-el-row] .el-kind', { hasText: 'rect' }).click();
      await setValue(page, '[data-pr-stroke]', '#123456');
      assert.match(await exported(page, 'svg'), /<rect [^>]*fill="none" stroke="#123456" stroke-width="1"/, 'a color for the outline shows it');
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-817 many kept parts are drawn once when they come back, not again for each of them',
    async run({ open }) {
      const session = await open(), { page } = session;
      await page.addInitScript(() => {
        const draw = CanvasRenderingContext2D.prototype.drawImage;
        window.drawn = 0;
        CanvasRenderingContext2D.prototype.drawImage = function (...input) { window.drawn++; return draw.apply(this, input); };
      });
      await session.openTool('vector-suite');
      let inner = '<linearGradient id="g"><stop stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient>';
      for (let i = 0; i < 80; i++) inner += `<rect x="${i % 10 * 20}" y="${Math.floor(i / 10) * 20}" width="${10 + i % 7}" height="15" fill="url(#g)"/>`;
      const { png, said } = await same(page, svg(inner));
      assert.match(said, /80 parts stay as in the file/);
      await page.waitForFunction(() => /linearGradient/.test(localStorage.getItem('localkit:autosave-vector')));
      await session.openTool('vector-suite');
      await page.waitForFunction(() => /^Restored/.test(document.querySelector('.vector-studio [role=status]').textContent) && window.drawn >= 80);
      const inked = () => page.locator('[data-stage]').evaluate(stage => { const { data } = stage.getContext('2d').getImageData(0, 0, stage.width, stage.height); let sum = 0; for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 2] > 200 && data[i + 1] < 20) sum++; return sum / data.length * 4; });
      assert.ok(await inked() > .3, 'the artboard shows all parts');
      // The artboard may be drawn again because its place gets another size. For each part would be more than 3,000.
      const times = await page.evaluate(() => window.drawn);
      assert.ok(times <= 400, `parts were drawn ${times} times`);
      assert.equal(differing(rgba(png), rgba(await exported(page, 'png'))), 0);
    },
  },
  {
    tool: 'vector-suite',
    name: 'LK-817 a drawing with 20,000 shapes opens and stays usable',
    async run({ open }) {
      const { page } = await studio(open);
      let inner = '';
      for (let i = 0; i < 20000; i++) inner += `<path d="M${i % 200 * 5} ${Math.floor(i / 200) * 10}h4v8z" fill="#${(i * 37 % 4096).toString(16).padStart(3, '0')}" stroke="#000" stroke-width=".2"/>`;
      // Counts how often the page gets its turn while the file is read, which does not depend on how busy the computer is.
      await page.evaluate(() => {
        window.turns = 0;
        const line = document.querySelector('.vector-studio [role=status]'), timer = setInterval(() => { if (/^Imported/.test(line.textContent)) clearInterval(timer); else window.turns++; }, 5);
        document.querySelector('[data-open]').addEventListener('change', () => { window.turns = 0; }, { capture: true, once: true });
      });
      assert.match(await openMarkup(page, svg(inner, 'viewBox="0 0 1000 1000"'), 'map.svg', 60000), /20000 elements/);
      const turns = await page.evaluate(() => window.turns);
      // Usually 13 to 20 times, on a slow computer more often, and once or never when the file is read in one piece.
      assert.ok(turns >= 5, `the page answers while the file is opened, not only ${turns} times`);
      assert.equal(await rows(page), 200);
      assert.match(await page.locator('[data-element-list]').textContent(), /19801 to 20000 of 20000/, 'the list begins with the selected element');
      await page.locator('[data-list-step="-1"]').click();
      assert.match(await page.locator('[data-element-list]').textContent(), /19601 to 19800 of 20000/);
      assert.equal(await page.evaluate(() => document.activeElement.dataset.listStep), '-1');
      await dragOn(page, [502.5, 503], [600, 700]);
      const [, x, y] = (await page.locator('[data-selection-readout]').textContent()).match(/ (\d+),(\d+) 4×8/);
      near([Number(x), Number(y)], [598, 697], 1.5);
      assert.equal((await exported(page, 'svg')).match(/<path/g).length, 20000);
    },
  },
  {
    tool: 'svg-optimizer',
    name: 'LK-114 a rule for links with a prefix applies only to these, and unclosed brackets do not hold up the page',
    async run({ open }) {
      const session = await open();
      const run = async markup => { const result = await session.runTool('svg-optimizer', { files: { name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(markup) } }); assert.equal(result.error, undefined); return result.files[0].bytes; };
      const links = '<defs><circle id="q" r="30"/></defs><use href="#q" x="50" y="50"/><use xlink:href="#q" x="150" y="50"/>', frame = 'viewBox="0 0 200 100" width="200" height="100"';
      const png = async css => execFileSync('rsvg-convert', [], { input: await run(svg(`<style>@namespace xlink "http://www.w3.org/1999/xlink";${css}</style>${links}`, frame)) });
      const one = await png('use[xlink|href="#q"]{fill:red}');
      near(pixel(one, 50, 50), [0, 0, 0, 255]);
      near(pixel(one, 150, 50), [255, 0, 0, 255]);
      const both = await png('use[*|href="#q"]{fill:red}');
      near(pixel(both, 50, 50), [255, 0, 0, 255]);
      near(pixel(both, 150, 50), [255, 0, 0, 255]);
      // Work that grows with the square of this length takes minutes, and runTool() waits 30 seconds.
      await run(svg(`<style>${'[href="'.repeat(80000)}</style><rect width="20" height="20"/>`, frame));
    },
  },
].map(check => ({ timeout: 180000, ...check })); // Most of them open, export and draw several files.
