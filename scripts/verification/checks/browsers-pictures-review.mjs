// SVG files whose look depends on the size at which a browser draws them, in the small pictures that the page shows of them, and
// what is around the svg element of a file. These checks run in Chromium, Firefox and WebKit.
import assert from 'node:assert/strict';
import { until } from '../browser.mjs';
import { editor } from '../image-editor-page.mjs';
import { difference, render } from '../pdf-read.mjs';
import { different, inStudio } from './browsers-pictures.mjs';

const timeout = 60000, inner = '<rect width="100" height="100" fill="#c00"/><circle cx="50" cy="50" r="30" fill="#fc0"/>';
const drawing = (css, side) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${side}" height="${side}" style="${css}">${inner}</svg>`;
const file = (markup, name = 'a.svg') => ({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(markup) });
const link = markup => 'data:image/svg+xml,' + encodeURIComponent(markup);
// The share of clear red and yellow in a picture on the page once it has settled: all of `inner` is one of them.
const colored = async (page, selector) => {
  const image = page.locator(selector).first();
  await image.scrollIntoViewIfNeeded();
  return until(() => page.evaluate(async selector => {
    const image = document.querySelector(selector), to = Object.assign(document.createElement('canvas'), { width: 100, height: 100 }).getContext('2d', { willReadFrequently: true });
    // As large as on the page, because browsers lay the drawing out at that size.
    const shown = new Image();
    await new Promise((resolve, reject) => { shown.onload = resolve; shown.onerror = reject; shown.src = image.src; });
    to.drawImage(shown, 0, 0, 100, 100);
    const { data } = to.getImageData(0, 0, 100, 100);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 180 && data[i + 2] < 60 && data[i + 3] > 200) count++;
    // A picture in a picture, or one with shares instead of pixels, was put in the place of the file.
    return /[\d.]+v[wh]\b|<image /.test(await (await fetch(image.src)).text()) && count / 1e4;
  }, selector), Boolean, 'a picture of the drawing with colors');
};

export const checks = [
  {
    tool: 'svg-optimizer', name: 'the small pictures of results, of Your Files and of dropped files show a large drawing with padding', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true }), { page } = session, markup = drawing('padding:400px', 4000);
      const { files: [made] } = await session.runTool('svg-optimizer', { files: file(markup) }), saved = Buffer.from(made.bytes).toString();
      // The picture on the page is another one, and the file to save stays as it was.
      assert.match(saved, /padding:400px/);
      assert.ok(await colored(page, '#result .download-list img') > .75);
      assert.equal(await page.locator('#result .download-list a.download-link').first().evaluate(async link => (await fetch(link.href)).text()), saved);
      await page.evaluate(() => { location.hash = '#/gallery'; });
      await page.waitForSelector('[data-lib-thumb] img');
      assert.ok(await colored(page, '[data-lib-thumb] img') > .75);
      await page.evaluate(text => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([text], 'b.svg', { type: 'image/svg+xml' }));
        document.body.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
      }, markup);
      await page.waitForSelector('[data-drop-preview] img');
      assert.ok(await colored(page, '[data-drop-preview] img') > .75);
      assert.deepEqual(session.log.filter(line => /pageerror/.test(line)), []);
    },
  },
  {
    tool: 'image-resize', name: 'paths, depth and round corners with a gradient on the svg element look the same at every size of a drawing', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true }), faults = [], box = 'padding:20px;border-radius:60px 10px;';
      const files = {
        'a path that cuts off': [by => `clip-path:path('M0 0H${100 * by}V${150 * by}z')`],
        'a turn in depth': [by => `transform:perspective(${200 * by}px) rotateY(30deg)`],
        // In a page these backgrounds end at the round corners.
        'a gradient with round corners': [by => `${box.replace(/\d+(?=px)/g, value => value * by)}background:linear-gradient(#0a0,#00c)`, `<linearGradient id="g" x2="0" y2="1"><stop stop-color="#0a0"/><stop offset="1" stop-color="#00c"/></linearGradient><path d="M60 0H230A10 10 0 0 1 240 10V180A60 60 0 0 1 180 240H10A10 10 0 0 1 0 230V60A60 60 0 0 1 60 0z" fill="url(#g)"/><clipPath id="c"><path d="M40 0H200V160A40 40 0 0 1 160 200H0V40A40 40 0 0 1 40 0z"/></clipPath><g transform="translate(20 20)"><g clip-path="url(#c)"><g transform="scale(2)">${inner}</g></g></g>`],
      };
      for (const [name, [css, same]] of Object.entries(files)) for (const side of [3000, 12000]) {
        const wanted = same ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">${same}</svg>` : drawing(css(1), 200);
        const { error, files: [made] = [] } = await session.runTool('image-resize', { files: file(drawing(css(side / 200), side)), width: 200, height: 200 });
        const count = error ?? await different(session.page, link(wanted), 'data:image/png;base64,' + Buffer.from(made.bytes).toString('base64'));
        if (!(count <= 150)) faults.push(`${name}, ${side} pixels: ${count}`);
      }
      assert.deepEqual(faults, []);
    },
  },
  {
    tool: 'svg-to-png', name: 'a drawing that holds another drawing keeps it in tools, in the Image Editor and in a PDF', timeout,
    async run({ open }) {
      const session = await open({ plainHttp: true }), faults = [], within = side => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${side}" height="${side}"><image width="100" height="100" href="${link(drawing('', 100))}"/></svg>`;
      // Each file is a new one, because browsers remember what they have drawn.
      for (const [i, tool] of ['svg-to-png', 'image-resize', 'image-convert'].entries()) {
        const { error, files: [made] = [] } = await session.runTool(tool, { files: file(within(200 + i)), ...tool === 'image-resize' ? { width: 200, height: 200 } : {} });
        const count = error ?? await different(session.page, link(drawing('', 200)), 'data:image/png;base64,' + Buffer.from(made.bytes).toString('base64'));
        if (!(count <= 60)) faults.push(`${tool}: ${count}`);
      }
      const pages = [];
      for (const markup of [within(210), drawing('', 210)]) pages.push(render((await session.runTool('images-to-pdf', { files: file(markup) })).files[0].bytes));
      if (difference(...pages) > .001) faults.push('images-to-pdf');
      const it = await editor(open, null);
      await it.open(file(within(220)));
      const seen = await it.page.evaluate(() => document.querySelector('[data-stage]').toDataURL());
      if (await different(it.page, link(drawing('', 220)), seen, { isPreview: true }) > 500) faults.push('image-editor');
      assert.deepEqual(faults, []);
    },
  },
  {
    tool: 'vector-suite', name: 'style rules that name what a gradient lies in count for it', timeout,
    async run({ open }) {
      const session = await open(), page = await session.openTool('vector-suite'), faults = [], media = css => `<style>@media (min-width:1px){${css}}</style>`;
      const gradient = '<linearGradient id="g"><stop stop-color="#c00"/><stop offset="1" stop-color="#c00"/></linearGradient>', filled = '<rect x="20" y="20" width="160" height="160" fill="url(#g)"/>', many = '<path class="m"/>'.repeat(3000);
      const files = {
        'definitions': `${media('defs stop{stop-color:#00c}')}<defs>${gradient}</defs>${filled}`,
        'definitions in the drawing': `${media('svg>defs>#g>stop{stop-color:#00c}')}<defs>${gradient}</defs>${filled}`,
        'a symbol': `${media('symbol stop{stop-color:#00c}')}<symbol>${gradient}</symbol>${filled}`,
        'a part of the file': `<style>@scope (defs){#g stop{stop-color:#00c}}</style><defs>${gradient}</defs>${filled}`,
        'a part of the file, with neighbors': `<style>@scope (defs){.m~#g stop{stop-color:#00c}}</style><defs>${many}${gradient}</defs>${filled}`,
      };
      for (const [name, body] of Object.entries(files)) {
        const markup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">${body}</svg>`, first = await inStudio(page, markup), again = await inStudio(page, first.text);
        for (const [where, seen] of [['svg', first.svg], ['png', first.png], ['svg opened again', again.svg]]) { const count = await different(page, link(markup), seen); if (count > 60) faults.push(`${name}: ${count} pixels are different in the ${where}`); }
      }
      assert.deepEqual(faults, []);
    },
  },
  {
    tool: 'vector-suite', name: 'a drawing with round corners and a border gets an artboard with room for all of its sides, and the page says so', timeout,
    async run({ open }) {
      const session = await open(), page = await session.openTool('vector-suite'), css = 'border:10px solid #00c;padding:5px';
      assert.match((await inStudio(page, drawing(css + ';border-radius:20px', 200))).said, /on a 115×115 artboard\..*has room for the border and the padding/);
      // Without them it stays as large as the file says, as a picture is.
      const { said } = await inStudio(page, drawing(css, 200));
      assert.match(said, /on a 100×100 artboard/);
      assert.doesNotMatch(said, /has room/);
      assert.match((await inStudio(page, drawing('outline:3px solid #000', 200))).said, /Left out of a\.svg: the outline of the drawing/);
    },
  },
];
