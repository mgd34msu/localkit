// Vector Studio: files with blend modes, clip paths, style rules and reused shapes look the same on the artboard, in the
// PNG and in the exported SVG, and the panels can be used with the keyboard.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const svg = (inner, attributes = 'viewBox="0 0 200 200" width="200" height="200"') => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${attributes}>${inner}</svg>`;
const statusOf = page => page.locator('.vector-studio [role=status]').first().textContent();
async function studio(open, options) {
  const session = await open(options), page = await session.openTool('vector-suite');
  page.setDefaultTimeout(60000);
  return { session, page };
}
async function openMarkup(page, markup, name = 'drawing.svg') {
  await page.evaluate(() => { document.querySelector('.vector-studio [role=status]').textContent = ''; });
  await page.locator('[data-open]').setInputFiles({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(markup) });
  await page.waitForFunction(() => /^(Imported|Could not)|cannot be opened/.test(document.querySelector('.vector-studio [role=status]').textContent));
  return statusOf(page);
}
// The SVG as text, or the PNG as a data address.
async function exported(page, kind, scale = '1') {
  await page.evaluate(({ kind, scale }) => {
    document.querySelector('[data-export-link]').innerHTML = '';
    document.querySelector('[data-png-scale]').value = scale;
    document.querySelector(`[data-export-${kind}]`).click();
  }, { kind, scale });
  await page.waitForSelector('[data-export-link] a', { state: 'attached' });
  return page.locator('[data-export-link] a').evaluate(async (link, kind) => {
    const blob = await (await fetch(link.href)).blob();
    if (kind === 'svg') return blob.text();
    return new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsDataURL(blob); });
  }, kind);
}
const linkTo = markup => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup);
// How many pixels of two pictures are clearly different. Transparent pixels are alike, whatever color they hold. Firefox and
// Safari put the edges of pictures inside of pictures up to one pixel beside those of shapes, so there a neighbour may match.
const differing = (page, one, other) => page.evaluate(async links => {
  const [a, b] = await Promise.all(links.map(async link => {
    const image = new Image(), canvas = Object.assign(document.createElement('canvas'), { width: 200, height: 200 }), to = canvas.getContext('2d');
    image.src = link;
    await image.decode();
    to.drawImage(image, 0, 0, 200, 200);
    return to.getImageData(0, 0, 200, 200).data;
  }));
  const near = /Chrome/.test(navigator.userAgent) ? [0] : [0, -1, 1].flatMap(x => [0, -200, 200].map(y => (x + y) * 4));
  const isOther = (i, j) => [0, 1, 2, 3].some(k => Math.abs((k === 3 ? a[i + 3] : a[i + k] * a[i + 3] / 255) - (k === 3 ? b[j + 3] : b[j + k] * b[j + 3] / 255)) > 40);
  let count = 0;
  for (let i = 0; i < a.length; i += 4) if (near.every(by => !(i + by >= 0 && i + by < a.length) || isOther(i, i + by))) count++;
  return count;
}, [one, other]);
const colorAt = (page, link, ...places) => page.evaluate(async ([link, places]) => {
  const image = new Image(), canvas = Object.assign(document.createElement('canvas'), { width: 200, height: 200 }), to = canvas.getContext('2d');
  image.src = link;
  await image.decode();
  to.drawImage(image, 0, 0, 200, 200);
  return places.map(([x, y]) => [...to.getImageData(x, y, 1, 1).data]);
}, [link, places]);
// Opens a file and compares both exports with the browser's own drawing of it.
async function same(page, name, markup) {
  const said = await openMarkup(page, markup, name + '.svg'), out = await exported(page, 'svg'), png = await exported(page, 'png');
  assert.ok(await differing(page, linkTo(markup), linkTo(svg(''))) > 100, `${name}: the original shows something`);
  const inSvg = await differing(page, linkTo(markup), linkTo(out)), inPng = await differing(page, linkTo(markup), png);
  assert.ok(inSvg <= 60, `${name}: ${inSvg} pixels of the SVG differ from the original: ${out.slice(0, 900)}`);
  assert.ok(inPng <= 60, `${name}: ${inPng} pixels of the PNG differ from the original. ${said}`);
  return { said, out, png };
}
async function sameAll(open, files) {
  const { session, page } = await studio(open), results = {};
  for (const [name, markup] of Object.entries(files)) results[name] = await same(page, name, markup);
  assert.deepEqual(session.log.filter(line => /pageerror/.test(line)), []);
  return results;
}
const pick = (page, tool) => page.locator(`[data-vector-tool="${tool}"]`).click();
async function onStage(page, ...points) {
  await page.locator('[data-stage]').scrollIntoViewIfNeeded();
  const box = await page.locator('[data-stage]').boundingBox();
  const board = await page.evaluate(() => [document.querySelector('[data-board-w]').value, document.querySelector('[data-board-h]').value].map(Number));
  return points.map(([x, y]) => [box.x + x / board[0] * box.width, box.y + y / board[1] * box.height]);
}
const click = async (page, place) => page.mouse.click(...(await onStage(page, place))[0]);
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
const focused = page => page.evaluate(() => { const node = document.activeElement, row = node.closest('[data-el-row]'); return [node.getAttributeNames().find(name => name.startsWith('data-')) ?? node.tagName, row && [...row.parentNode.querySelectorAll('[data-el-row]')].indexOf(row)]; });

const yellow = '<rect width="200" height="200" fill="#ffcc00"/>', mixed = 'mix-blend-mode:multiply', blue = `<rect x="50" y="50" width="100" height="100" fill="#00ccff" style="${mixed}"/>`;
const clip = '<clipPath id="c"><rect x="50" y="50" width="100" height="100"/></clipPath>';

// How many pixels of a PNG are clearly different from the browser's own drawing of an SVG in that size, and how large it is
const unlike = (page, markup, png) => page.evaluate(async ([markup, png]) => {
  const [drawing, picture] = await Promise.all([markup, png].map(async link => { const image = new Image(); image.src = link; await image.decode(); return image; })), { naturalWidth: w, naturalHeight: h } = picture;
  const [a, b] = [drawing, picture].map(image => { const to = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d'); to.drawImage(image, 0, 0, w, h); return to.getImageData(0, 0, w, h).data; });
  let count = 0;
  for (let i = 0; i < a.length; i += 4) if ([0, 1, 2, 3].some(k => Math.abs((k === 3 ? a[i + 3] : a[i + k] * a[i + 3] / 255) - (k === 3 ? b[i + 3] : b[i + k] * b[i + 3] / 255)) > 12)) count++;
  return [count, w, h];
}, [linkTo(markup), png]);

export const checks = [
  {
    tool: 'vector-suite',
    name: 'the tiles of a pattern have sharp edges in the PNG too, at every PNG scale and also in parts that were moved',
    async run({ open }) {
      const { session, page } = await studio(open), tiles = '<pattern id="t" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="10" height="10" fill="#0a0"/><circle cx="15" cy="15" r="4" fill="#0cf"/></pattern>';
      const drawing = (inner, size = 200) => svg(tiles + inner, `viewBox="0 0 200 200" width="${size}" height="${size}"`), part = '<rect x="84" y="103" width="35" height="66" fill="url(#t)"/>';
      for (const [name, inner] of Object.entries({ one: part, group: `<g transform="translate(11 10)">${part}<rect x="7" y="4" width="41" height="33" fill="url(#t)"/></g>`, reused: `<g id="p">${part}</g><use href="#p" x="-49" y="-23"/>`, larger: `<g transform="scale(2)"><rect x="13" y="7" width="35" height="41" fill="url(#t)"/></g>` })) {
        await openMarkup(page, drawing(inner), name + '.svg');
        for (const scale of [1, 2, 3, 4]) assert.deepEqual(await unlike(page, drawing(inner, 200 * scale), await exported(page, 'png', String(scale))), [0, 200 * scale, 200 * scale], `${name} at ${scale}×`);
      }
      await openMarkup(page, drawing(part), 'moved.svg');
      await page.locator('[data-stage]').focus();
      for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
      assert.deepEqual((await unlike(page, drawing(`<g transform="translate(-3 0)">${part}</g>`), await exported(page, 'png')))[0], 0, 'moved with the arrow keys');
      assert.deepEqual(session.log.filter(line => /pageerror/.test(line)), []);
    },
  },
  {
    tool: 'vector-suite',
    name: 'blend modes look the same in isolated groups, in groups with an opacity and in groups that stay as in the file',
    async run({ open }) {
      const files = await sameAll(open, {
        illustrator: svg(`<style>.cls-1{isolation:isolate;}.cls-2{fill:#ffcc00;}.cls-3{fill:#00ccff;${mixed};}</style><g class="cls-1"><g id="Layer_1"><rect class="cls-2" width="200" height="200"/><rect class="cls-3" x="50" y="50" width="100" height="100"/></g></g>`),
        root: svg(yellow + blue, 'viewBox="0 0 200 200" width="200" height="200" style="isolation:isolate"'),
        isolated: svg(`${yellow}<g style="isolation:isolate"><circle cx="80" cy="100" r="50" fill="#0cf"/><circle cx="120" cy="100" r="50" fill="#f0a" style="${mixed}"/></g>`),
        opacity: svg(`${yellow}<g opacity=".9">${blue}</g>`),
        background: svg(`<circle cx="80" cy="100" r="50" fill="#0cf"/>${blue}`, 'viewBox="0 0 200 200" width="200" height="200" style="background:#fc0"'),
        uncut: svg(`${yellow}<clipPath id="c"><rect width="200" height="200"/></clipPath><g clip-path="url(#c)">${blue}</g>`),
        inner: svg(`${yellow}<svg x="60" y="60" width="60" height="60"><rect width="100" height="100" fill="#0cf" style="${mixed}"/></svg>`),
        languages: svg(`${yellow}<switch><g systemLanguage="xx"/><g>${blue}</g></switch>`),
        reused: svg(`${yellow}<defs><g id="q">${blue}</g></defs><g opacity=".9"><use href="#q"/></g>`),
        lines: svg(`<path d="M20 100H180" stroke="#fc0" stroke-width="60"/><g style="isolation:isolate"><path d="M100 20V180" stroke="#0cf" stroke-width="60" style="${mixed}"/></g>`),
      });
      assert.match(files.illustrator.said, /: 2 elements .*1 part stays .*blending/, 'the shapes of an Illustrator file can still be edited');
      assert.match(files.isolated.said, /: 2 elements .*1 part stays .*blending/, 'what blends in a group stays together');
    },
  },
  {
    tool: 'vector-suite',
    name: 'the opacity of a part that blends is the same in both exports',
    async run({ open }) {
      const { page } = await studio(open);
      await openMarkup(page, svg(yellow + blue));
      await page.locator('[data-el-row] .el-kind').first().click();
      await setValue(page, '[data-pr-opacity]', 80);
      const out = linkTo(await exported(page, 'svg')), png = await exported(page, 'png');
      assert.equal(await differing(page, out, png), 0);
      const [middle] = await colorAt(page, out, [100, 100]);
      assert.ok(middle[0] > 45 && middle[0] < 57 && middle[2] < 5, `the square mixes with the yellow, not ${middle}`);
    },
  },
  {
    tool: 'vector-suite',
    name: 'a clip path stays when it cuts an outline, an arrowhead or a filter, and goes when it cuts nothing',
    async run({ open }) {
      const marker = '<marker id="m" markerWidth="6" markerHeight="6" refX="3" refY="3"><rect width="6" height="6" fill="blue"/></marker>';
      const files = await sameAll(open, {
        symbol: svg('<symbol id="s" viewBox="0 0 10 10"><rect width="10" height="10" fill="lime" stroke="red" stroke-width="3"/></symbol><use href="#s" x="20" y="20" width="100" height="100"/>'),
        outline: svg(`${clip}<rect clip-path="url(#c)" x="50" y="50" width="100" height="100" fill="lime" stroke="red" stroke-width="30"/>`),
        inner: svg('<svg x="50" y="50" width="100" height="100"><rect width="100" height="100" fill="lime" stroke="red" stroke-width="30"/></svg>'),
        line: svg(`${clip}<g clip-path="url(#c)"><path d="M50 50H150" stroke="red" stroke-width="30"/></g>`),
        ends: svg(`${clip}<g clip-path="url(#c)"><path d="M50 100H150" stroke="#00f" stroke-width="30" stroke-linecap="round"/></g>`),
        corner: svg('<clipPath id="c"><rect x="20" y="50" width="130" height="100"/></clipPath><g clip-path="url(#c)"><path d="M30 70L140 100L30 130" fill="none" stroke="#00f" stroke-width="16" stroke-miterlimit="10"/></g>'),
        arrow: svg(`${marker}${clip}<g clip-path="url(#c)"><path d="M60 50V150" stroke="red" stroke-width="8" marker-end="url(#m)"/></g>`),
        filter: svg('<clipPath id="c"><rect x="20" y="20" width="100" height="100"/></clipPath><g clip-path="url(#c)"><rect x="30" y="30" width="80" height="80" fill="#c0c" style="filter:drop-shadow(30px 30px 0 #080)"/></g>'),
        fits: svg('<clipPath id="c"><rect x="20" y="20" width="160" height="160"/></clipPath><g clip-path="url(#c)"><rect x="40" y="40" width="120" height="120" fill="#fc0" stroke="#00f" stroke-width="20"/></g>'),
        across: svg(`${clip}<g clip-path="url(#c)"><rect x="50" y="50" width="100" height="100" fill="#ddd"/><path d="M50 100H150" stroke="#00f" stroke-width="4"/></g>`),
        icon: svg('<symbol id="s" viewBox="0 0 24 24" fill="none" stroke="#05c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></symbol><use href="#s" x="20" y="20" width="96" height="96"/>'),
        far: svg('<marker id="m" viewBox="0 0 10 10" refX="-10" refY="5" markerWidth="8" markerHeight="8"><rect width="10" height="10" fill="#080"/></marker><path d="M20 100H60" stroke="#c00" stroke-width="6" marker-end="url(#m)"/>'),
      });
      for (const name of ['symbol', 'outline', 'inner', 'line', 'ends', 'corner', 'arrow', 'filter']) assert.match(files[name].said, /clipping/, name);
      for (const name of ['fits', 'across', 'icon']) assert.doesNotMatch(files[name].said, /stays? as in the file/, name);
    },
  },
  {
    tool: 'vector-suite',
    name: 'lines that cross or touch in a transparent group are one part, and lines apart from each other are not',
    async run({ open }) {
      const files = await sameAll(open, {
        cross: svg('<g opacity=".5" stroke="red" stroke-width="30"><path d="M20 100H180"/><path d="M100 20V180"/></g>'),
        touch: svg('<g opacity=".5" stroke="red" stroke-width="30" fill="none"><path d="M20 80H180"/><path d="M20 100H180"/></g>'),
        icon: svg('<g opacity=".4" stroke="#1C274C" stroke-width="3" stroke-linecap="round"><path d="M4 12H20"/><path d="M12 4V20"/></g>', 'viewBox="0 0 24 24" width="200" height="200" fill="none"'),
        apart: svg('<g opacity=".5" stroke="red" stroke-width="30"><path d="M20 50H180"/><path d="M20 150H180"/></g>'),
      });
      for (const name of ['cross', 'touch', 'icon']) assert.match(files[name].said, /: 1 element .*transparent groups/, name);
      assert.match(files.apart.said, /: 2 elements on a 200×200 artboard\.$/);
    },
  },
  {
    tool: 'vector-suite',
    name: 'values keep their weight against style rules that stay in the file',
    async run({ open }) {
      const box = (attributes, x = 20) => `<rect ${attributes} x="${x}" y="20" width="60" height="100"/>`, red = '@media (min-width:1px){.a{fill:red}}';
      const fades = '<linearGradient id="g"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient>';
      const files = await sameAll(open, {
        // A rule can name a group in which a gradient stands.
        around: svg(`<style>@media (min-width:1px){#q stop{stop-color:#0a0}}</style><g id="q">${fades}${box('fill="url(#g)"')}</g>`),
        aroundReused: svg(`<style>@media (min-width:1px){#q stop:first-child{stop-color:#0a0}}</style><g id="q">${fades}${box('fill="url(#g)"')}</g><use href="#q" x="80"/>`),
        aroundMeasured: svg(`<style>@media (min-width:1px){#q stop:first-child{stop-color:#0a0}}</style><g id="q">${fades.replace('id="g"', 'id="g" gradientUnits="userSpaceOnUse" x1="10%" x2="70%"')}${box('fill="url(#g)"')}</g><use href="#q" x="80"/>`),
        aroundTwice: svg(`<style>@media (min-width:1px){#q>g[id=p] stop{stop-color:#0a0}}</style><g id="q"><g id="p">${fades}</g>${box('fill="url(#g)"')}</g>${box('fill="url(#g)"', 100)}`),
        attribute: svg(`<style>${red}</style>${box('class="a" style="fill:blue"')}`),
        id: svg(`<style>#q{fill:blue}${red}</style>${box('id="q" class="a"')}`),
        later: svg(`<style>${red}.a{fill:blue}</style>${box('class="a"')}`),
        earlier: svg(`<style>.a{fill:blue}${red}</style>${box('class="a"')}`),
        between: svg(`<style>${red}rect.a{fill:blue}@media (min-width:1px){rect.a{fill:orange}}.c.c.c{fill:green}</style>${box('class="a"')}${box('class="a c"', 100)}`),
        variable: svg(`<style>:root{--m:#c00}@media (min-width:1px){:root{--m:#08c}}.a{fill:var(--m)}</style>${box('class="a"')}`),
        important: svg(`<style>.a{fill:blue !important}@media (min-width:1px){.a{fill:red !important}.b{fill:red !important}}</style>${box('class="a"')}${box('class="b" style="fill:blue"', 100)}`),
        layer: svg(`<style>@layer x{.a.a{fill:red}}.a{fill:blue}</style>${box('class="a"')}`),
        parents: svg(`<style>@media (min-width:1px){svg>g>rect{fill:lime}:root>circle{fill:red}.logo circle{stroke:#000;stroke-width:6px}}</style><g>${box('')}</g><circle cx="140" cy="140" r="30"/>`, 'viewBox="0 0 200 200" width="200" height="200" class="logo"'),
      });
      assert.deepEqual(await Promise.all(['attribute', 'id', 'later'].map(async name => /style="fill:blue"/.test(files[name].out))), [true, true, true]);
      // Programs that know no @media rules draw the color that is meant without one.
      const plain = execFileSync('magick', ['-', '-format', '%[pixel:p{50,50}]', 'info:'], { input: execFileSync('rsvg-convert', [], { input: files.earlier.out }) }).toString();
      assert.match(plain, /blue|0,0,255/);
    },
  },
  {
    tool: 'vector-suite',
    name: 'style rules of an opened file change neither new shapes nor the background',
    async run({ open }) {
      const { page } = await studio(open);
      await openMarkup(page, svg('<style>.k{fill:green}@media (min-width:1px){rect{fill:red}}rect:hover{fill:orange}</style><rect class="k" x="10" y="10" width="40" height="40"/>'));
      await page.locator('[data-board-bg]').selectOption('white');
      await pick(page, 'rect');
      await dragOn(page, [80, 80], [150, 150]);
      const out = await exported(page, 'svg'), png = await exported(page, 'png');
      for (const link of [linkTo(out), png]) assert.deepEqual(await colorAt(page, link, [65, 65], [120, 120], [30, 30]), [[255, 255, 255, 255], [59, 130, 246, 255], [0, 128, 0, 255]]);
      const reached = await page.evaluate(out => {
        const drawing = new DOMParser().parseFromString(out, 'image/svg+xml'), rules = drawing.querySelector('style').textContent;
        return [...rules.matchAll(/([^{}\n]*rect):hover/g)].flatMap(([, selector]) => [...drawing.querySelectorAll(selector)].map(node => node.getAttribute('class')));
      }, out);
      assert.deepEqual(reached, ['k'], 'the rule for the pointer reaches only the shape that came with it');
      await openMarkup(page, out);
      assert.equal(await differing(page, linkTo(out), linkTo(await exported(page, 'svg'))), 0, 'the exported file opens with the same look');
    },
  },
  {
    tool: 'vector-suite',
    name: 'definitions keep the color, the letter spacing and the sizes in percent that they have in the file',
    async run({ open }) {
      const stops = '<stop stop-color="currentColor"/><stop offset="1" stop-color="white"/>', area = attributes => `<rect x="10" y="10" width="180" height="180" ${attributes}/>`;
      const pattern = (attributes, inner) => svg(`<g ${attributes}><pattern id="f" width="60" height="40" patternUnits="userSpaceOnUse">${inner}</pattern></g>${area('fill="url(#f)"')}`);
      await sameAll(open, {
        gradient: svg(`<g color="#a0f"><linearGradient id="g">${stops}</linearGradient>${area('fill="url(#g)"')}</g>`),
        root: svg(`<radialGradient id="g">${stops}</radialGradient>${area('fill="url(#g)"')}`, 'viewBox="0 0 200 200" width="200" height="200" color="#a0f"'),
        variable: svg(`<g style="--c:#a0f"><linearGradient id="g"><stop style="stop-color:var(--c)"/><stop offset="1" stop-color="white"/></linearGradient></g>${area('fill="url(#g)"')}`),
        filter: svg(`<g color="red"><filter id="f"><feFlood flood-color="currentColor"/><feComposite in2="SourceGraphic" operator="in"/></filter></g>${area('filter="url(#f)"')}`),
        letters: pattern('fill="lime" letter-spacing="8"', '<text y="30" font-size="20">ab</text>'),
        words: pattern('fill="lime" word-spacing="20"', '<text y="30" font-size="20">a b</text>'),
        order: pattern('fill="lime" stroke="#00f" stroke-width="6" paint-order="stroke"', '<text y="30" font-size="28">ab</text>'),
        percent: svg('<clipPath id="c"><circle cx="50%" cy="50%" r="20%"/></clipPath><rect width="20000" height="20000" fill="#36c" clip-path="url(#c)"/>', 'viewBox="0 0 20000 20000" width="200" height="200"'),
        absent: svg('<linearGradient id="c" gradientUnits="userSpaceOnUse"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient><rect width="200" height="200" fill="url(#c)"/>'),
      });
    },
  },
  {
    tool: 'vector-suite',
    name: 'a viewBox with numbers that are too large is ignored, and a stored artboard without a size opens',
    async run({ open }) {
      let { session, page } = await studio(open);
      for (const view of ['0 0 1e400 100', '0 0 1e39 100', '1e400 0 100 100']) assert.match(await openMarkup(page, svg('<rect width="50" height="50"/>', `viewBox="${view}"`)), /: 1 element on a 800×600 artboard\. Left out of drawing\.svg: a viewBox with numbers that are too large\.$/, view);
      assert.match(await exported(page, 'svg'), /viewBox="0 0 800 600" width="800" height="600"/);
      // What the Studio stored for such a file before.
      ({ session, page } = await studio(open));
      await page.goto(session.origin + '/healthz');
      await page.evaluate(() => localStorage.setItem('localkit:autosave-vector', JSON.stringify({ version: 2, board: { w: null, h: .01 }, boardBg: 'dark', selectedId: 1, extras: {}, elements: [{ id: 1, name: 'rect 1', type: 'rect', x: null, y: 0, w: 50, h: 50, fill: '#cc0000', stroke: 'none', strokeW: 0, opacity: 1 }, { id: 2, name: 'text 2', type: 'raw', rawTag: 'text', rawInner: '<text y="50">a</text>', needs: [], m: [null, 0, 0, null, null, null], bbox: { x: null, y: 0, w: 0, h: 0 }, view: { x: 0, y: 0, w: 10, h: null } }] })));
      await session.openTool('vector-suite');
      await page.waitForFunction(() => /^Restored/.test(document.querySelector('.vector-studio [role=status]').textContent));
      assert.match(await statusOf(page), /The size of its artboard was lost, so it is 800×600 now\./);
      assert.match(await exported(page, 'svg'), /<rect x="0" y="0" width="50" height="50" fill="#cc0000"\/>/);
      assert.deepEqual(session.log.filter(line => /pageerror/.test(line)), []);
    },
  },
  {
    tool: 'vector-suite',
    name: 'long paths and pictures that are used often stay in the file once',
    async run({ open }) {
      const { page } = await studio(open);
      const long = 'M0 0' + Array.from({ length: 4000 }, (_, i) => `L${i % 17} ${i % 13}`).join('');
      const often = svg(`<defs><path id="p" d="${long}"/></defs>` + Array.from({ length: 200 }, (_, i) => `<use href="#p" x="${i % 20 * 10}" y="${Math.floor(i / 20) * 10}" fill="#c0c"/>`).join(''));
      const { out, said } = await same(page, 'often', often);
      assert.ok(out.length < often.length * 2, `${often.length} characters became ${out.length}`);
      assert.match(said, /reused shapes/);
      const once = await same(page, 'once', svg(`<defs><path id="p" d="${long}"/></defs><use href="#p" x="20" y="20" fill="#c0c"/>`));
      assert.match(once.said, /: 1 element on a 200×200 artboard\.$/, 'what is used once can be edited');
      const few = await same(page, 'few', svg(`<defs><path id="p" d="M0 0H20V20Z"/></defs>${Array.from({ length: 60 }, (_, i) => `<use href="#p" x="${i % 9 * 21}" y="${Math.floor(i / 9) * 21}" fill="#c0c"/>`).join('')}`));
      assert.match(few.said, /: 60 elements on a 200×200 artboard\.$/, 'so can short ones');
    },
  },
  {
    tool: 'vector-suite',
    name: 'the Elements list works with the keyboard',
    async run({ open }) {
      const { page } = await studio(open);
      await openMarkup(page, svg('<rect id="a" width="20" height="20"/><rect id="b" x="30" width="20" height="20"/><rect id="c" x="60" width="20" height="20"/>'));
      const names = () => page.locator('[data-el-name]').evaluateAll(list => list.map(input => input.value));
      await page.locator('[data-el-forward]').last().focus();
      await page.keyboard.press('Enter');
      assert.deepEqual([await names(), await focused(page)], [['c', 'a', 'b'], ['data-el-forward', 1]]);
      await page.keyboard.press('Enter');
      assert.deepEqual([await names(), await focused(page)], [['a', 'c', 'b'], ['data-el-forward', 0]]);
      await page.keyboard.press('Enter');
      assert.equal(await statusOf(page), 'a is at the front already.');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      assert.deepEqual([await names(), await focused(page)], [['c', 'a', 'b'], ['data-el-back', 1]]);
      // From the name of the last row back to the button that selects it.
      await page.locator('[data-el-name]').last().focus();
      await page.keyboard.press('Shift+Tab');
      assert.deepEqual(await focused(page), ['data-el-select', 2]);
      await page.keyboard.press('Enter');
      assert.deepEqual(await focused(page), ['data-el-select', 2]);
      assert.equal(await page.locator('[data-props] .dock-sub').textContent(), 'b');
      assert.deepEqual(await page.locator('[data-el-select]').evaluateAll(list => list.map(node => node.getAttribute('aria-pressed'))), ['false', 'false', 'true']);
      await page.locator('[data-el-del]').nth(1).focus();
      await page.keyboard.press('Enter');
      assert.deepEqual([await names(), await focused(page)], [['c', 'b'], ['data-el-del', 1]]);
      await page.locator('[data-pr-topath]').focus();
      await page.keyboard.press('Enter');
      assert.deepEqual((await focused(page))[0], 'data-pr-topath');
      assert.equal(await statusOf(page), 'Converted to path. Use the Nodes tool to edit it.');
    },
  },
  {
    tool: 'vector-suite',
    name: 'the artboard gets the size that is entered, within its limits',
    async run({ open }) {
      const { page } = await studio(open);
      const resize = async (w, h) => { await page.locator('[data-board-w]').fill(String(w)); await page.locator('[data-board-h]').fill(String(h)); await page.locator('[data-apply-board]').click(); return statusOf(page); };
      assert.match(await openMarkup(page, svg('<rect width="24" height="12"/>', 'viewBox="0 0 24 24" width="240" height="240"')), /on a 24×24 artboard\. The file asks for 240×240 pixels/);
      assert.match(await exported(page, 'svg'), /viewBox="0 0 24 24" width="240" height="240"/);
      assert.equal(await resize(100, 100), 'Artboard resized to 100×100.');
      assert.match(await exported(page, 'svg'), /viewBox="0 0 100 100" width="100" height="100"/);
      await exported(page, 'png');
      assert.equal(await statusOf(page), 'PNG exported at 1× (100×100).');
      assert.equal(await resize(50000, -40), 'Artboard resized to 8000×10. Each side can have 10 to 8000 pixels.');
      assert.deepEqual([await page.locator('[data-board-w]').inputValue(), await page.locator('[data-board-h]').inputValue()], ['8000', '10']);
      await menu(page, 'undo');
      await menu(page, 'undo');
      assert.match(await exported(page, 'svg'), /viewBox="0 0 24 24" width="240" height="240"/, 'Undo brings the size of the file back');
    },
  },
  {
    tool: 'vector-suite',
    name: 'a shape that is still being drawn is in neither export',
    async run({ open }) {
      const { page } = await studio(open);
      await openMarkup(page, svg('<rect x="1" y="1" width="20" height="20" fill="red"/>'));
      await pick(page, 'polygon');
      await page.locator('[data-stroke-w]').fill('10');
      await click(page, [50, 100]);
      await click(page, [150, 100]);
      const png = await exported(page, 'png');
      assert.match(await statusOf(page), /^PNG exported .* The shape that is still being drawn is not in it\.$/);
      const out = await exported(page, 'svg');
      assert.equal(await statusOf(page), 'SVG exported with 1 element. The shape that is still being drawn is not in it.');
      assert.equal(await differing(page, png, linkTo(out)), 0);
      assert.deepEqual(await colorAt(page, png, [100, 100]), [[0, 0, 0, 0]]);
      await click(page, [100, 150]);
      assert.equal(await differing(page, await exported(page, 'png'), linkTo(await exported(page, 'svg'))) < 60, true);
      assert.equal(await statusOf(page), 'SVG exported with 2 elements.');
    },
  },
  {
    tool: 'vector-suite',
    name: 'a hidden part is not aligned, and every command says what is missing',
    async run({ open }) {
      const { page } = await studio(open);
      await openMarkup(page, svg('<rect x="50" y="50" width="20" height="20" display="none" fill="red"/>'));
      await page.locator('[data-align="right"]').evaluate(node => node.click());
      assert.match(await statusOf(page), /is hidden, .* not aligned\.$/);
      assert.doesNotMatch(await exported(page, 'svg'), /translate/);
      await openMarkup(page, svg('<path d="M10 10H100V100Z" fill="red"/>'));
      await page.locator('[data-pr-topath]').click();
      assert.equal(await statusOf(page), 'This is already a path.');
      await pick(page, 'select');
      await click(page, [150, 180]);
      assert.equal(await page.locator('[data-selection-readout]').textContent(), 'Nothing selected');
      for (const action of ['topath', 'forward', 'backward', 'dup', 'del']) {
        await page.evaluate(() => { document.querySelector('.vector-studio [role=status]').textContent = ''; });
        await menu(page, action);
        assert.equal(await statusOf(page), 'Select an element first.', action);
      }
    },
  },
  {
    tool: 'vector-suite',
    name: 'text has a size above 0, characters that a file may have and a whole emoji in its name',
    async run({ open }) {
      const { page } = await studio(open, { plainHttp: true });
      await openMarkup(page, svg('<rect width="5" height="5"/>'));
      const place = async (text, size) => {
        await pick(page, 'text');
        await page.locator('[data-text-size]').fill(size);
        await page.locator('[data-text-value]').evaluate((node, text) => { node.value = text; }, text);
        await click(page, [50, 50]);
      };
      await place('a\u0002b\u000cc', '-5');
      const out = await exported(page, 'svg');
      assert.match(out, /<text [^>]*font-size="48"[^>]*>abc<\/text>/);
      assert.equal(await page.evaluate(out => new DOMParser().parseFromString(out, 'image/svg+xml').querySelector('parsererror')?.textContent, out), undefined);
      await setValue(page, '[data-pr-text]', 'd\u0001e');
      assert.match(await exported(page, 'svg'), />de<\/text>/);
      await place('123456789012345😀 and more', '20');
      assert.equal(await page.locator('[data-el-name]').first().inputValue(), 'Text: 123456789012345😀');
      // Such characters can also be in a file.
      await openMarkup(page, svg('<text x="20" y="100" font-size="40" textLength="90">a&#2;b</text>'));
      assert.equal(await page.evaluate(out => new DOMParser().parseFromString(out, 'image/svg+xml').querySelector('parsererror')?.textContent, await exported(page, 'svg')), undefined);
    },
  },
  {
    tool: 'vector-suite',
    name: 'every id is in the exported file once, and copies of a part refer to their own',
    async run({ open }) {
      const { page } = await studio(open);
      const group = '<g id="grp" opacity=".5" aria-labelledby="r"><linearGradient id="g"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient><rect id="r" x="20" y="20" width="80" height="80" fill="url(#g)"/><use href="#r" x="40" y="40"/></g>';
      await openMarkup(page, svg(group));
      await page.locator('[data-el-dup]').first().click();
      const out = await exported(page, 'svg'), ids = [...out.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
      assert.deepEqual(ids, ['grp', 'g', 'r', 'grp-2', 'g-2', 'r-2']);
      assert.match(out, /aria-labelledby="r-2".*fill="url\(#g-2\)".*href="#r-2"/);
      assert.ok(await differing(page, linkTo(out), await exported(page, 'png')) <= 60);
      // Rules that name an id count for the copies too.
      await openMarkup(page, svg('<style>@media (min-width:1px){#a>rect{fill:red}}</style><g id="a"><rect x="20" y="20" width="60" height="60"/></g>'));
      await page.locator('[data-el-dup]').first().click();
      const ruled = await exported(page, 'svg');
      assert.equal(new Set(ruled.match(/ id="[^"]+"/g)).size, 2);
      assert.equal(await differing(page, linkTo(ruled), await exported(page, 'png')), 0);
      assert.deepEqual(await colorAt(page, linkTo(ruled), [30, 30], [88, 88]), [[255, 0, 0, 255], [255, 0, 0, 255]]);
    },
  },
  {
    tool: 'vector-suite',
    name: 'classes, labels and data attributes stay with their shapes and with the file, and those of groups are named as left out',
    async run({ open }) {
      const { page } = await studio(open);
      const shape = '<rect class="part" role="img" aria-label="left" data-part="1" id="q" x="10" y="10" width="50" height="50"/>', root = 'viewBox="0 0 200 200" width="200" height="200" role="img" aria-labelledby="t" class="logo" data-kind="mark"';
      let said = await openMarkup(page, svg(`<title id="t">Logo</title><g><title>Wheel</title>${shape}</g><circle r="9" aria-labelledby="n"><title id="n">Dot</title><desc>Small</desc></circle>`, root), 'd.svg');
      let out = await exported(page, 'svg');
      assert.match(out, /^<svg [^>]*role="img" aria-labelledby="t" class="logo" data-kind="mark"[^>]*>\s*<title id="t">Logo<\/title>/);
      assert.match(out, /<rect id="q" [^>]*class="part" role="img" aria-label="left" data-part="1"\/>/);
      assert.match(out, /<ellipse [^>]*aria-labelledby="n"><title id="n">Dot<\/title><desc>Small<\/desc><\/ellipse>/);
      assert.match(said, /artboard\. Left out of d\.svg: names and labels of groups\.$/);
      await page.locator('[data-el-dup]').first().click();
      assert.match(await exported(page, 'svg'), /aria-labelledby="n"><title id="n">Dot<[^]*aria-labelledby="n-2"><title id="n-2">Dot</, 'a copy is named by its own title');
      said = await openMarkup(page, svg(shape, root), 'd.svg');
      assert.match(said, /: 1 element on a 200×200 artboard\.$/);
      await menu(page, 'topath');
      out = await exported(page, 'svg');
      assert.match(out, /<path id="q" [^>]*class="part" role="img" aria-label="left" data-part="1"\/>/);
      assert.match(out, /^<svg [^>]*class="logo"/);
    },
  },
  {
    tool: 'image-editor',
    name: 'an SVG in Latin-1 shows its letters',
    async run({ open }) {
      const session = await open(), page = await session.openTool('image-editor');
      const picture = async (encoding, bytes) => {
        const text = `<?xml version="1.0" encoding="${encoding}"?>${svg('<rect width="200" height="200" fill="#fff"/><text x="10" y="120" font-size="80" font-family="sans-serif">Gü</text>')}`;
        return page.evaluate(async bytes => {
          const [input] = document.querySelectorAll('#tool-widget input[type=file]'), files = new DataTransfer();
          files.items.add(new File([new Uint8Array(bytes)], 'letters.svg', { type: 'image/svg+xml' }));
          input.files = files.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
          for (let last = '', i = 0; i < 200; i++) {
            await new Promise(resolve => setTimeout(resolve, 100));
            const stage = [...document.querySelectorAll('#tool-widget canvas')].find(canvas => canvas.width === 200 && canvas.height === 200);
            const data = stage?.getContext('2d').getImageData(0, 0, 200, 200).data, seen = data?.some((value, at) => at % 4 === 0 && value < 60 && data[at + 3] > 200) ? data.join() : '';
            if (seen && seen === last) return [...data];
            last = seen;
          }
          return null;
        }, [...Buffer.from(text, bytes)]);
      };
      const latin = await picture('ISO-8859-1', 'latin1');
      await session.openTool('image-editor');
      const plain = await picture('UTF-8', 'utf8');
      assert.ok(latin && plain, 'both open');
      assert.equal(latin.filter((value, i) => Math.abs(value - plain[i]) > 40).length, 0);
    },
  },
];
