// Drawings that Chromium, Firefox and Safari show in different ways. Whatever a tool makes of one has to look as this browser
// shows the file itself. These checks run in Chromium, Firefox and WebKit.
import assert from 'node:assert/strict';
import { engine } from '../other-browsers.mjs';
import { different, inStudio, pngLink, shownInPage } from './browsers-pictures.mjs';

// How many pixels at the edges of a shadow may differ. More do on a Mac, where turned edges are softer.
const most = process.platform === 'darwin' ? 120 : 60;
const timeout = 60000, link = markup => 'data:image/svg+xml,' + encodeURIComponent(markup), file = (markup, name = 'a.svg') => ({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(markup) });
const drawing = (inner, css = '', more = '', size = 'viewBox="0 0 200 200" width="200" height="200"') => `<svg xmlns="http://www.w3.org/2000/svg" ${size} ${more} style="${css}">${inner}</svg>`;
const shapes = '<path d="M20 20h100v60z" fill="#c00"/><circle cx="150" cy="150" r="30" fill="#080"/>', wide = '<rect x="-50" y="-50" width="400" height="400" fill="#9cf"/><rect width="200" height="200" fill="none" stroke="#000" stroke-width="8"/>' + shapes;
const media = css => `<style>@media (min-width:1px){${css}}</style>`, yellow = '<rect width="200" height="200" fill="#fc0"/>', mixed = '<rect x="50" y="50" width="100" height="100" fill="#0cf" style="mix-blend-mode:multiply"/>';
const circle = '<clipPath id="k"><circle cx="100" cy="100" r="60"/></clipPath>', faded = '<mask id="m"><rect width="120" height="200" fill="#888"/></mask>';

const frames = {
  'a turned background': drawing(shapes, 'background:#fc0;transform:rotate(20deg) scale(.7)'),
  'a turned gradient': drawing(shapes, 'background:linear-gradient(#fc0,#0cf);transform:scale(.6)'),
  'turned by properties of their own': drawing(wide, 'rotate:20deg;scale:.6;translate:10px 5%'),
  'turned by a rule': drawing(media('svg{rotate:20deg;scale:.6}') + wide),
  'a transparent background': drawing(shapes, 'background:#fc0;opacity:.4'),
  'a clip path and a background': drawing(shapes, 'background:#fc0;clip-path:circle(80px)'),
  'a clip path with a name': drawing(circle + shapes, 'background:#fc0;clip-path:url(#k)'),
  'a clip path in larger units': drawing('<clipPath id="k"><rect x="20" y="20" width="100" height="100"/></clipPath><rect x="9" y="9" width="30" height="30" fill="#0a0"/>', '', 'clip-path="url(#k)"', 'viewBox="0 0 50 50" width="200" height="200"'),
  'a mask and a background': drawing(faded + shapes, 'background:#fc0;mask:url(#m)'),
  'a filter and a background': drawing(shapes, 'background:#fc0;filter:invert(1)'),
  'a filter alone': drawing(shapes, 'filter:invert(1)'),
  'a hidden drawing with a background': drawing('<rect width="90" height="90" fill="#c00" visibility="visible"/>', 'background:#fc0;visibility:hidden'),
  'a margin': drawing(wide, 'margin:30px;background:#fc0'),
  'a place of its own': drawing(shapes, 'position:relative;left:30px;top:20px'),
  'an outline around a small drawing': drawing(shapes, 'outline:12px solid #00c;transform:scale(.6)'),
};
const edges = {
  'padding that the drawing reaches into': drawing(wide, 'padding:20px'),
  'padding, a border and a background': drawing(wide, 'padding:20px;border:10px solid #00c;background:#fc0'),
  'padding and larger units': drawing('<rect x="-9" y="-9" width="70" height="70" fill="#9cf"/><circle cx="20" cy="20" r="9"/>', 'padding:20px;background:#eee', '', 'viewBox="0 0 50 50" width="200" height="200"'),
  'padding with rules that stay': drawing(media('*{opacity:.9}rect{stroke:#0a0;transform:translate(4px,4px)}:root{padding:20px}') + wide),
  'padding, turned': drawing(wide, 'padding:20px;transform:scale(.6) rotate(20deg)'),
  dots: drawing(shapes, 'border:12px dotted #00c'),
  'a carved border': drawing(shapes, 'color:red;border:14px ridge'),
  'a background that something blends with': drawing(mixed, 'background:#fc0'),
  'a reused part that blends with the background': drawing(`<defs><g id="q">${mixed}</g></defs><use href="#q"/>`, 'background:#fc0'),
  'blending in a clipped group': drawing(`<clipPath id="k"><rect width="200" height="200"/></clipPath>${yellow}<g clip-path="url(#k)">${mixed}</g>`),
  'blending in a moved group': drawing(`${yellow}<g transform="translate(5)"><rect width="90" height="90" fill="#f0a"/><g>${mixed}</g></g><circle cx="150" cy="150" r="60" fill="#080"/>`),
  'blending in a group with a filter': drawing(`<filter id="f"><feOffset/></filter>${yellow}<g filter="url(#f)">${mixed}</g>`),
  'blending in what is reused elsewhere': drawing(`<defs><g id="q">${mixed}</g></defs>${yellow}<use href="#q" x="5" y="5"/>`),
  'a clipped group with everything in it': drawing(`<clipPath id="k"><rect x="20" y="20" width="100" height="100"/></clipPath><g clip-path="url(#k)">${yellow}${mixed}</g>`),
};
// With round corners Vector Studio shows a drawing as a web page does, and there these count for the background too.
const rounded = Object.fromEntries(Object.entries({
  'a clip path': ['clip-path:circle(80px at 90px 90px)'], 'a clip path with a border': ['clip-path:circle(80px at 90px 90px);border:10px solid #00c;padding:10px'], 'a clip path with a name': ['clip-path:url(#k)', circle + shapes],
  'a clip path and a gradient': ['clip-path:circle(80px);background:linear-gradient(red,blue)'], 'a clip path, turned': ['clip-path:circle(80px);transform:rotate(20deg) scale(.7)'], 'a mask': ['mask:linear-gradient(#000,transparent)'], 'a filter': ['filter:invert(1)'],
  'all of them with rules that stay': ['filter:blur(3px);mask:linear-gradient(#000,transparent)', media('svg{clip-path:circle(80px)}rect{fill:#c00;clip-path:circle(50px)}') + '<rect x="20" y="20" width="150" height="150"/>'],
}).map(([name, [css, inner = shapes]]) => [name, drawing(inner, 'border-radius:40px;background:#fc0;' + css)]));
const studio = (name, files, isPage) => ({
  tool: 'vector-suite', name, timeout,
  async run({ open }) {
    const session = await open({ plainHttp: true }), page = await session.openTool('vector-suite'), beside = await page.context().newPage(), faults = [];
    for (const [name, markup] of Object.entries(files)) {
      const wanted = isPage ? pngLink(await shownInPage(beside, markup)) : link(markup), first = await inStudio(page, markup), again = await inStudio(page, first.text);
      // Safari hides all of a hidden drawing.
      if (!isPage && !/hidden/.test(name)) assert.ok(await different(page, wanted, link('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"/>'), { isExact: true }) > 1000, `${name}: the browser shows something`);
      for (const [where, seen] of [['svg', first.svg], ['png', first.png], ['svg opened again', again.svg], ['png opened again', again.png]]) {
        const count = await different(page, wanted, seen, { isExact: true });
        if (count > 60) faults.push(`${name}: ${count} pixels are different in the ${where}. ${first.said}`);
      }
      const stage = isPage ? 0 : await different(page, wanted, first.stage, { isPreview: true });
      if (stage > 400) faults.push(`${name}: ${stage} pixels are different in the preview.`);
    }
    await beside.close();
    assert.deepEqual(faults, []);
    assert.deepEqual(session.log.filter(line => /pageerror/.test(line)), []);
  },
});

const logo = '<path d="M150 0h20v20z"/><g class="o"><g id="t" class="t"><rect class="x" width="60" height="60"/></g></g><use href="#t" x="100" y="100"/>', reused = Object.fromEntries(Object.entries({
  'the group around it': '.o .x{fill:#c00}', 'its place': '.o>.t>.x{fill:#c00}', 'the root': ':root .x{fill:#c00}', 'the only one': '#t:only-child .x{fill:#c00}', 'the last one': '.t:last-child .x{fill:#c00}', 'not in a group': '.t:not(.o *) .x{fill:#c00}', 'what stands before': 'path+.o .x{fill:#c00}',
}).map(([name, css]) => [name, drawing(`<style>.x{fill:#0a0}${css}</style>${logo}`)]));
const large = {
  'a clip path with a name': by => [`clip-path:url(#k)`, `<clipPath id="k"><circle cx="${80 * by}" cy="${80 * by}" r="${60 * by}"/></clipPath>`],
  'a clip path with a name as an attribute': by => ['', `<clipPath id="k"><circle cx="${80 * by}" cy="${80 * by}" r="${60 * by}"/></clipPath>`, 'clip-path="url(#k)"'],
  'a path with padding': by => [`padding:${20 * by}px;clip-path:path('M0 0H${100 * by}V${150 * by}z')`, ''],
  'along a path': by => [`offset-path:path('M${100 * by} ${100 * by}L${150 * by} ${150 * by}');offset-distance:50%`, ''],
  'a turn in depth with padding': by => [`padding:${20 * by}px;transform:perspective(${200 * by}px);rotate:y 30deg`, ''],
};

// A canvas is no measure for shadows, because Safari draws those of CSS there in another way than on the page. Playwright's
// Firefox takes no photo with a clear background.
const onPage = async (page, address) => {
  await page.setContent('<!doctype html><style>body{margin:0}img{display:block}</style><img width="200" height="200">');
  await page.evaluate(async address => { const image = document.querySelector('img'); await new Promise((done, fail) => { image.onload = done; image.onerror = () => fail(new Error('No picture')); image.src = address; }); await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); }, address);
  return pngLink((await page.screenshot({ clip: { x: 0, y: 0, width: 200, height: 200 }, omitBackground: engine !== 'firefox' })).toString('base64'));
};
const letters = (css, more = '') => drawing(`<text x="20" y="100" font-family="sans-serif" font-weight="700" font-size="70" fill="#c00" style="${css}">HE</text>${more}`);
const shadows = {
  'a shadow of the svg element': drawing(shapes, 'background:#fc0;box-shadow:30px 20px 0 #00c;transform:scale(.6)'),
  'a shadow of the svg element, turned': drawing(shapes, 'background:#fc0;box-shadow:30px 20px 0 #00c;transform:scale(.6) rotate(20deg)'),
  'a shadow of text': letters('text-shadow:30px 20px 0 #00c'),
  'a soft shadow of text': letters('text-shadow:20px 40px 6px #00c'),
  'shadows of text to the left and up': letters('text-shadow:-15px -40px 0 #00c,20px 30px 0 #0a0', shapes),
  'a shadow of text by a rule': drawing('<style>text{text-shadow:30px 20px 0 #00c}</style><text x="20" y="100" font-family="sans-serif" font-weight="700" font-size="70" fill="#c00">HE</text>', 'background:#fc0'),
};

export const checks = [
  studio('the svg element of a drawing looks as in this browser when it is turned, cut off, transparent, filtered or moved', frames),
  studio('padding, borders and parts that blend look as in this browser', edges),
  studio('with round corners, a clip path, a mask and a filter of the svg element count for its background too, as in a web page', rounded, true),
  studio('rules about the place of a reused shape count as in this browser', reused),
  {
    tool: 'svg-optimizer', name: 'rules about the place of a reused shape count as in this browser', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true }), faults = [];
      for (const [name, input] of Object.entries(reused)) {
        const { text } = await session.runTool('svg-optimizer', { input }), count = await different(session.page, link(input), link(text));
        if (count > 60) faults.push(`${name}: ${count} pixels are different. ${text}`);
      }
      assert.deepEqual(faults, []);
    },
  },
  {
    tool: 'image-resize', name: 'clip paths with a name, places along a path and padding look the same in a very large drawing', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true }), faults = [], made = (values, by) => { const [css, inner, more] = values(by); return drawing(inner + '<rect width="100" height="100" fill="#9cf"/><path d="M10 10h60v40z" fill="#c00"/>', css, more, `viewBox="0 0 100 100" width="${200 * by}" height="${200 * by}"`); };
      for (const [name, values] of Object.entries(large)) for (const by of [15, 60]) {
        const { error, files: [out] = [] } = await session.runTool('image-resize', { files: file(made(values, by)), width: 200, height: 200 });
        const count = error ?? await different(session.page, link(made(values, 1)), pngLink(Buffer.from(out.bytes).toString('base64')));
        if (!(count <= 150)) faults.push(`${name}, ${200 * by} pixels: ${count}`);
      }
      assert.deepEqual(faults, []);
    },
  },
  {
    tool: 'vector-suite', name: 'shadows of the svg element and of text have the same place at every size', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true }), page = await session.openTool('vector-suite'), beside = await page.context().newPage(), faults = [];
      for (const [name, markup] of Object.entries(shadows)) {
        const wanted = await onPage(beside, link(markup)), first = await inStudio(page, markup), again = await inStudio(page, first.text);
        await page.evaluate(() => { document.querySelector('[data-export-link]').innerHTML = ''; document.querySelector('[data-png-scale]').value = '2'; document.querySelector('[data-export-png]').click(); });
        await page.waitForSelector('[data-export-link] a', { state: 'attached' });
        const twice = await page.locator('[data-export-link] a').evaluate(async link => { const bitmap = await createImageBitmap(await (await fetch(link.href)).blob()), canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height }); canvas.getContext('2d').drawImage(bitmap, 0, 0); return canvas.toDataURL(); });
        for (const [where, seen] of [['svg', await onPage(beside, first.svg)], ['png', first.png], ['png of twice the size', twice], ['svg opened again', await onPage(beside, again.svg)], ['png opened again', again.png]]) {
          const count = await different(page, wanted, seen);
          if (count > most) faults.push(`${name}: ${count} pixels are different in the ${where}. ${first.said}`);
        }
        const stage = await different(page, engine === 'firefox' ? link(markup) : wanted, first.stage, { isPreview: true });
        if (stage > 400) faults.push(`${name}: ${stage} pixels are different in the preview.`);
      }
      assert.deepEqual(faults, []);
      assert.deepEqual(session.log.filter(line => /pageerror/.test(line)), []);
    },
  },
  {
    tool: 'svg-to-png', name: 'shadows of the svg element and of text have the same place at every size', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true }), beside = await session.page.context().newPage(), faults = [];
      for (const [name, markup] of Object.entries(shadows)) {
        const wanted = await onPage(beside, link(markup));
        for (const [tool, values] of [['svg-to-png', {}], ['image-resize', { width: 100, height: 100 }], ['image-resize', { width: 900, height: 900 }]]) {
          const { error, files: [out] = [] } = await session.runTool(tool, { files: file(markup), ...values });
          const count = error ?? await different(session.page, wanted, pngLink(Buffer.from(out.bytes).toString('base64')));
          if (!(count <= (values.width === 100 ? 250 : most))) faults.push(`${tool} ${values.width ?? ''}, ${name}: ${count} pixels are different`);
        }
      }
      assert.deepEqual(faults, []);
    },
  },
  {
    tool: 'svg-to-png', name: 'a photo in a drawing in a drawing in a drawing is in the PNG and in Vector Studio', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true }), faults = [], around = markup => drawing(`<image width="200" height="200" href="${link(markup)}"/>`);
      // Each file is a new one, because browsers remember what they have drawn. A long one takes a while to be read.
      const nested = name => around(around(around(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><!--${name.repeat(5000)}--><rect width="200" height="200" fill="#c00"/></svg>`))), red = link(drawing('<rect width="200" height="200" fill="#c00"/>'));
      for (const name of ['one', 'two', 'three']) {
        const { error, files: [out] = [] } = await session.runTool('svg-to-png', { files: file(nested(name)) });
        const count = error ?? await different(session.page, red, pngLink(Buffer.from(out.bytes).toString('base64')));
        if (count !== 0) faults.push(`${name}: ${count} pixels are missing in the PNG`);
      }
      const page = await session.openTool('vector-suite'), { png, stage } = await inStudio(page, nested('four'));
      if (await different(page, red, png)) faults.push('Vector Studio, PNG');
      if (await different(page, red, stage, { isPreview: true }) > 400) faults.push('Vector Studio, preview');
      assert.deepEqual(faults, []);
    },
  },
];
