// Pictures that browsers show in their own ways: round corners of an svg element, lengths in pixels on it, and PNG files whose
// pixels are all there although a checksum is wrong. These checks run in Chromium, Firefox and WebKit.
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';
import { editor } from '../image-editor-page.mjs';
import { pixelData } from '../images.mjs';
import { difference, render } from '../pdf-read.mjs';

const timeout = 60000;
const svgFile = (markup, name = 'a.svg') => ({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(markup) });
const drawing = (inner, css = '', more = 'viewBox="0 0 200 200" width="200" height="200"') => `<svg xmlns="http://www.w3.org/2000/svg" ${more} style="${css}">${inner}</svg>`;
// What a web page shows with this markup in it, as a PNG file. It has the room that the page gives to the svg element with its
// border and its padding, wherever a transform moves it.
export async function shownInPage(page, markup) {
  await page.setContent(`<!doctype html><style>body{margin:0;background:#fff}div{overflow:hidden}div>svg{display:block}</style><div>${markup}</div>`);
  const [width, height] = await page.evaluate(() => {
    const box = document.querySelector('div'), svg = box.firstElementChild, look = getComputedStyle(svg), sum = (...names) => names.reduce((all, name) => all + (parseFloat(look[name]) || 0), 0);
    const isInside = look.boxSizing === 'border-box', wide = isInside ? parseFloat(look.width) : sum('width', 'paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth');
    const high = isInside ? parseFloat(look.height) : sum('height', 'paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth');
    box.style.cssText = `width:${wide}px;height:${high}px`;
    return [wide, high];
  });
  return (await page.screenshot({ clip: { x: 0, y: 0, width: Math.round(width), height: Math.round(height) } })).toString('base64');
}
// Opens a file in Vector Studio and returns what it says, its elements and what it exports, as { said, kinds, svg, png, stage }.
export async function inStudio(page, markup) {
  await page.evaluate(() => { document.querySelector('.vector-studio [role=status]').textContent = ''; });
  await page.locator('[data-open]').setInputFiles(svgFile(markup));
  await page.waitForFunction(() => /^Imported|cannot be opened/.test(document.querySelector('.vector-studio [role=status]').textContent));
  const said = await page.locator('.vector-studio [role=status]').first().textContent(), out = {};
  for (const kind of ['svg', 'png']) {
    await page.evaluate(kind => { document.querySelector('[data-export-link]').innerHTML = ''; document.querySelector('[data-png-scale]').value = '1'; document.querySelector(`[data-export-${kind}]`).click(); }, kind);
    await page.waitForSelector('[data-export-link] a', { state: 'attached' });
    out[kind] = await page.locator('[data-export-link] a').evaluate(async link => {
      const reader = new FileReader(), blob = await (await fetch(link.href)).blob();
      return new Promise(done => { reader.onload = () => done(reader.result); reader.readAsDataURL(blob); });
    });
  }
  return { said, ...out, text: Buffer.from(out.svg.split(',')[1], 'base64').toString(), stage: await page.locator('[data-stage]').evaluate(stage => stage.toDataURL()), kinds: await page.locator('[data-el-row] .el-kind').allTextContents() };
}
// Counts the pixels of 200 by 200, or of the PNG file `wanted` with `isExact`, that are clearly different from those of `wanted`, on white. An edge may lie one pixel beside
// its place, so a pixel counts only when none around it is alike.
// With two of `wanted` a pixel may be as in one of them or, at a soft edge, a mix of both. The preview lies on a background of its own, so with `isPreview` only what is opaque in `wanted` counts.
export const different = (page, wanted, seen, { isPreview = false, isExact = false } = {}) => page.evaluate(async ([sources, isPreview, isExact]) => {
  let solid, wide = 200, high = 200;
  // Firefox shows a picture in a picture in a picture only when it has loaded the innermost ones before.
  const load = async source => {
    const markup = source.startsWith('data:image/svg') ? await (await fetch(source)).text() : '';
    for (const [, link] of markup.matchAll(/"(data:image\/[^"]*)"/g)) { const inner = link.replaceAll('&amp;', '&'); await load(inner); await new Promise(done => { const image = new Image(); image.onload = image.onerror = done; image.src = inner; }); }
  };
  for (const source of sources) await load(source);
  const images = await Promise.all(sources.map(async source => { const image = new Image(); await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('No picture: ' + source.slice(0, 200))); image.src = source; }); return image; }));
  if (isExact) [wide, high] = [images[0].naturalWidth, images[0].naturalHeight];
  const shown = images.map((image, i) => {
    const to = Object.assign(document.createElement('canvas'), { width: wide, height: high }).getContext('2d', { willReadFrequently: true });
    if (!i) { to.drawImage(image, 0, 0, wide, high); solid = to.getImageData(0, 0, wide, high).data; }
    to.fillStyle = '#fff';
    to.fillRect(0, 0, wide, high);
    to.drawImage(image, 0, 0, wide, high);
    return to.getImageData(0, 0, wide, high).data;
  });
  const b = shown.pop();
  if (shown[1]) for (const part of [.25, .5, .75]) shown.push(shown[0].map((value, i) => value * part + shown[1][i] * (1 - part)));
  const isOther = (a, i, j) => [0, 1, 2].some(k => Math.abs(a[i + k] - b[j + k]) > 90);
  let count = 0;
  for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) {
    const near = [-1, 0, 1].flatMap(dx => [-1, 0, 1].map(dy => [x + dx, y + dy])).filter(([nx, ny]) => nx >= 0 && nx < wide && ny >= 0 && ny < high);
    if ((!isPreview || solid[(y * wide + x) * 4 + 3] === 255) && shown.every(a => near.every(([nx, ny]) => isOther(a, (y * wide + x) * 4, (ny * wide + nx) * 4)))) count++;
  }
  return count;
}, [[wanted, seen].flat(), isPreview, isExact]);
export const pngLink = base64 => 'data:image/png;base64,' + base64;

const star = '<path d="M100 40l18 40 44 5-33 30 9 43-38-22-38 22 9-43-33-30 44-5z" fill="#fc0"/>', full = '<rect width="200" height="200" fill="#c00"/>', media = css => `<style>@media (min-width:1px){${css}}</style>`;
export const round = {
  background: [drawing(star, 'background:#0a0;border-radius:50px'), 2],
  'a rectangle over everything': [drawing(full + star, 'border-radius:50px'), 2],
  'a line over the corners': [drawing('<path d="M0 0L200 200M0 200L200 0" stroke="#00c" stroke-width="20" fill="none"/>' + star, 'background:#0a0;border-radius:50%'), 3],
  'corners of their own': [drawing(full + star, 'background:#0a0;border-radius:80px 20px 0 40px / 40px 60px 0 100px'), 3],
  border: [drawing(full + star, 'background:#0a0;border-radius:60px;border:10px solid #00c'), 4],
  'border and padding': [drawing(full + star, 'background:#0a0;border-radius:60px;border:10px solid #00c;padding:15px'), 4],
  'padding only': [drawing(full + star, 'background:#0a0;border-radius:60px;padding:15px'), 3],
  'a dashed border': [drawing('', 'background:#ff0;border:10px dashed #00c;border-radius:60px')],
  'dashes beside a solid side': [drawing('', 'background:#ff0;border:12px dashed #00c;border-left:8px solid #c00;border-radius:50px;transform:scale(.9)')],
  'dots beside dashes': [drawing('', 'background:#ff0;border:14px dotted #00c;border-top:10px dashed #c00;border-radius:60px 30px;transform:scale(.8)')],
  'dashes of two widths': [drawing('', 'background:#ff0;border-style:dashed;border-color:#00c;border-width:16px 8px;border-radius:40px;transform:scale(.8)')],
  'dashes and a corner that is not round': [drawing('', 'background:#ff0;border:12px dashed #00c;border-bottom:6px solid #0a0;border-radius:0 50px 0 0;transform:scale(.9)')],
  'dashes with rules that stay': [drawing(`${media('path{fill:#c00;clip-path:none}svg *{transform:translate(3px,0)}')}<rect x="60" y="60" width="50" height="50"/>`, 'background:#ff0;border:12px dashed #00c;border-left:8px solid #c00;border-radius:50px')],
  'a box with its border inside of its size': [drawing(full + star, 'box-sizing:border-box;padding:20px;border:4px solid #00c;background:#0a0;border-radius:60px'), 4],
  'a border and another view': [drawing('<rect x="-50" y="-50" width="100" height="100" fill="#c00"/>', 'background:#0a0;border-radius:40px;border:6px double #00c', 'viewBox="-50 -50 100 100" width="188" height="188"')],
  'a gradient as the background': [drawing(star, 'background:linear-gradient(#0a0,#00c);border-radius:60px'), 2],
  'a gradient, a border and padding': [drawing(full + star, 'background:linear-gradient(90deg,#0a0,#ff0);border-radius:60px 20px;border:10px solid #00c;padding:15px')],
  'a gradient, turned and transparent': [drawing(star, 'background:linear-gradient(#0a0,#00c);border-radius:60px;opacity:.6;transform:rotate(30deg) scale(.7)')],
  'a gradient with rules that stay': [drawing(`${media('svg *{transform:rotate(5deg);opacity:.5}rect{fill:#c00}')}<rect x="80" y="80" width="40" height="40"/>`, 'background:linear-gradient(#0a0,#00c);border-radius:60px;border:4px solid #000;opacity:1;transform:none')],
  'a shadow inside': [drawing(star, 'background:#0a0;border-radius:60px;box-shadow:inset 0 0 0 12px #00c'), 3],
  turned: [drawing(full + star, 'background:#0a0;border-radius:60px;transform:rotate(30deg) scale(.7)'), 3],
  'turned, with a border': [drawing(full + star, 'background:#0a0;border-radius:60px;border:10px solid #00c;transform:rotate(30deg) scale(.6)')],
  transparent: [drawing(full + star, 'background:#0a0;border-radius:60px;opacity:.5')],
  'transparent background': [drawing('<circle cx="100" cy="100" r="60" fill="#c00"/>', 'background:rgba(0,0,200,.5);border-radius:60px'), 2],
  'a gradient': [drawing('<linearGradient id="g"><stop stop-color="#c00"/><stop offset="1" stop-color="#00c"/></linearGradient><rect width="200" height="200" fill="url(#g)"/>' + star, 'border-radius:50px'), 2],
  'a name that is taken': [drawing('<clipPath id="corners"><rect width="150" height="150"/></clipPath><rect width="200" height="200" fill="#c00" clip-path="url(#corners)"/>' + star, 'border-radius:50px'), 2],
  'a clip path of its own': [drawing(`<clipPath id="k"><rect width="200" height="100"/></clipPath>${full}`, 'border-radius:50px', 'viewBox="0 0 200 200" width="200" height="200" clip-path="url(#k)"')],
  'another view': [drawing('<rect x="10" y="10" width="20" height="20" fill="#c00"/><circle cx="20" cy="20" r="5" fill="#fc0"/>', 'background:#0a0;border-radius:50px', 'viewBox="10 10 20 20" width="200" height="200"'), 3],
  'a view of other proportions': [drawing('<rect x="-5" width="30" height="10" fill="#c00"/><circle cx="10" cy="5" r="4" fill="#fc0"/>', 'background:#0a0;border-radius:50px', 'viewBox="0 0 20 10" width="200" height="200"')],
  'a stretched view': [drawing('<rect width="20" height="10" fill="#c00"/>', 'border-radius:50px', 'viewBox="0 0 20 10" width="200" height="200" preserveAspectRatio="none"'), 1],
  'text at the edge': [drawing('<text x="4" y="24" font-size="40" font-family="sans-serif" fill="#00c">MMMMMMM</text>' + star, 'background:#fc0;border-radius:60px'), 3],
  'parts that blend': [drawing('<rect width="150" height="150" fill="#fc0"/><rect x="50" y="50" width="150" height="150" fill="#0cf" style="mix-blend-mode:multiply"/>', 'border-radius:50px')],
  'rules that stay': [drawing(`${media('rect{fill:#c00}*{stroke:#00c;stroke-width:6px}path{transform:translate(20px,0)}')}<rect width="200" height="200"/>${star}`, 'background:#0a0;border-radius:60px')],
  'rules that stay, for everything': [drawing(`${media('*{opacity:.7}:root{fill:#c00}:root>rect{stroke:#00c}')}<rect width="200" height="200"/>${star}`, 'border-radius:60px'), 1, true],
  'rules that stay, with a border': [drawing(`${media('rect{fill:#c00}:root{stroke:#00c}')}<rect width="200" height="200"/>${star}`, 'background:#0a0;border-radius:60px;border:10px solid #00c')],
  'rules that stay, with a link': [drawing(`${media('rect{fill:#c00}a path{stroke:#00c}')}<rect width="200" height="200"/><a href="#x">${star}</a>`, 'border-radius:60px;border:10px solid #00c')],
  'rules that stay, with a transform and transparent': [drawing(`${media('rect{fill:#c00}svg *{transform:rotate(5deg)}')}<rect width="200" height="200"/>${star}`, 'background:#0a0;border-radius:60px;border:10px solid #00c;opacity:.6')],
  'rules about neighbors': [drawing(`${media('rect:first-of-type{fill:#c00}path:last-child{fill:#00c}')}<rect width="200" height="200"/>${star}`, 'border-radius:60px')],
};
const roundCheck = files => ({
  tool: 'vector-suite', name: `round corners of the svg element cut off its background, its border and the drawing, as in a web page: ${files.map(([name]) => name).join('; ')}`, timeout,
  async run({ open }) {
    const session = await open(), page = await session.openTool('vector-suite'), beside = await page.context().newPage(), faults = [];
    const isChromium = await page.evaluate(() => /Chrome/.test(navigator.userAgent));
    for (const [name, [markup, count, isAlone]] of files) {
      // In a page, rules for * and :root reach the page itself. The one without a background looks the same alone.
      let wanted = isAlone ? 'data:image/svg+xml,' + encodeURIComponent(markup) : pngLink(await shownInPage(beside, markup)), first = await inStudio(page, markup), again = await inStudio(page, first.text);
      if (/round corners/.test(first.said) || count && first.kinds.length !== count) faults.push(`${name}: ${first.kinds.length} elements. ${first.said}`);
      assert.ok(await different(page, wanted, 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="200" height="200"/%3E') > 2000, `${name}: the page shows something`);
      // The Studio draws dashes and dots as Chromium does. The others have lengths of their own for them, so there each pixel
      // of the border may be as with a line or as with nothing in that place, and both have to occur.
      if (!isChromium && /dashed|dotted/.test(markup)) {
        wanted = [];
        for (const change of [css => css, css => css.replace(/"$/, ';border-color:transparent"')]) wanted.push(pngLink(await shownInPage(beside, markup.replace(/style="[^"]*"/, css => change(css.replace(/dashed|dotted/g, 'solid'))))));
        for (const one of wanted) assert.ok(await different(page, one, first.png) > 300, `${name}: there are dashes with gaps`);
      }
      for (const [where, seen] of [['svg', first.svg], ['png', first.png], ['svg opened again', again.svg], ['png opened again', again.png]]) {
        const count = await different(page, wanted, seen, { isExact: !isAlone });
        if (count > 60) faults.push(`${name}: ${count} pixels are different in the ${where}. ${first.said} ${first.text}`);
      }
      // The export looks the same where it stands in a page itself.
      const inPage = await different(page, wanted, pngLink(await shownInPage(beside, first.text)), { isExact: !isAlone });
      if (inPage > 60 && !isAlone) faults.push(`${name}: ${inPage} pixels are different where the export stands in a page`);
    }
    await beside.close();
    assert.deepEqual(faults, []);
    assert.deepEqual(session.log.filter(line => /pageerror/.test(line)), []);
  },
});
// A definition among so many neighbors that a copy of them cannot go along with it. The same rules count for it in the PNG, the
// preview and the SVG as in the file.
const crowd = (count, at = 'half-of-the-many-neighbors') => `<path class="${at}"/>`.repeat(count), gradient = id => `<linearGradient id="${id}"><stop stop-color="#c00"/><stop offset="1" stop-color="#c00"/></linearGradient>`;
const filled = '<rect x="20" y="20" width="160" height="160" fill="url(#g)"/>', many = crowd(4000);
const crowded = {
  'the last one': `${media('.half-of-the-many-neighbors{stroke:none}#g:last-child stop{stop-color:#00c}')}<defs>${many}${gradient('g')}</defs>${filled}`,
  'not the first one': `${media('.half-of-the-many-neighbors{stroke:none}#g:first-child stop{stop-color:#00c}')}<defs>${many}${gradient('g')}</defs>${filled}`,
  'behind another one': `${media('.half-of-the-many-neighbors+#g stop,path#nothing{stop-color:#00c}')}<defs>${many}${gradient('g')}</defs>${filled}`,
  'its number, with less weight than another rule': `${media('.half-of-the-many-neighbors{stroke:none}defs :nth-child(4001) stop{stop-color:#00c}#g stop:last-child{stop-color:#0a0}')}<defs>${many}${gradient('g')}</defs>${filled}`,
  'rules in rules': `${media('.half-of-the-many-neighbors{stroke:none}defs{fill:red;&amp; #g:last-child{stop{stop-color:#00c}}}')}<defs>${many}${gradient('g')}</defs>${filled}`,
  'in a group with a condition': `${media('.half-of-the-many-neighbors{stroke:none}g:has(#g) stop{stop-color:#00c}')}<defs><g>${many}${gradient('g')}</g></defs>${filled}`,
  'only for paper': `<style>@media print{.half-of-the-many-neighbors+#g stop{stop-color:#00c}}</style><defs>${many}${gradient('g')}</defs>${filled}`,
  'parts of a pattern and of a clip path': `${media('.half-of-the-many-neighbors~#p rect:last-child{fill:#00c}.half-of-the-many-neighbors~#k circle:first-child{r:70px}')}<defs>${many}<pattern id="p" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="20" height="20" fill="#fc0"/><rect width="10" height="20" fill="#c00"/></pattern><clipPath id="k"><circle cx="100" cy="100" r="20"/></clipPath></defs><rect width="200" height="200" fill="url(#p)" clip-path="url(#k)"/>`,
  'a reused shape': `${media('.half-of-the-many-neighbors{stroke:none}#m:first-child{stroke:#00c;stroke-width:20px}#m:nth-child(4001){fill:#0a0}')}<g>${many}<path id="m" d="M20 20h50v50z" fill="#c00"/></g><g><use href="#m" x="90" y="100"/></g>`,
  'sixty of them': `${media('.half-of-the-many-neighbors~linearGradient:nth-last-child(2n) stop{stop-color:#00c}')}<defs>${crowd(2000)}${Array.from({ length: 60 }, (_, i) => gradient('g' + i)).join('')}</defs>${Array.from({ length: 60 }, (_, i) => `<rect x="${i % 10 * 20}" y="${Math.floor(i / 10) * 30}" width="20" height="30" fill="url(#g${i})"/>`).join('')}`,
};
const crowdCheck = files => ({
  tool: 'vector-suite', name: `style rules about neighbors count for gradients, patterns and reused parts among thousands of others: ${files.map(([name]) => name).join('; ')}`, timeout,
  async run({ open }) {
    const session = await open(), page = await session.openTool('vector-suite'), faults = [];
    for (const [name, inner] of files) {
      const markup = drawing(inner), wanted = 'data:image/svg+xml,' + encodeURIComponent(markup), first = await inStudio(page, markup), again = await inStudio(page, first.text);
      if (/neighbors of reused parts/.test(first.said)) faults.push(`${name}: ${first.said}`);
      for (const [where, seen] of [['svg', first.svg], ['png', first.png], ['preview', first.stage], ['svg opened again', again.svg], ['png opened again', again.png]]) {
        const count = await different(page, wanted, seen, { isPreview: where === 'preview' });
        if (count > (where === 'preview' ? 400 : 60)) faults.push(`${name}: ${count} pixels are different in the ${where}.`);
      }
    }
    assert.deepEqual(faults, []);
    assert.deepEqual(session.log.filter(line => /pageerror/.test(line)), []);
  },
});
// ---- PNG files whose pixels are all there
const chunk = (name, data, isWrong) => {
  const part = Buffer.alloc(data.length + 12);
  part.writeUInt32BE(data.length);
  part.write(name, 4, 'latin1');
  part.set(data, 8);
  part.writeUInt32BE((crc32(part.subarray(4, -4)) ^ (isWrong ? 1 : 0)) >>> 0, data.length + 8);
  return part;
};
const channels = { 2: 3, 3: 1, 6: 4 }, across = 61, down = 47;
const colorOf = (x, y, i) => i === 3 ? 255 : 40 + (x * 5 + y * 11 + i * 60) % 200;
// `fault` is what is wrong with the file: the checksum behind the pixels ('sum'), a missing one ('none') or that of a part ('part')
function pngFile(fault, { kind = 2, rounds = false } = {}) {
  const rows = [], places = rounds ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  for (const [x0, y0, dx, dy] of places) for (let y = y0; y < down; y += dy) {
    rows.push(0);
    for (let x = x0; x < across; x += dx) for (let i = 0; i < channels[kind]; i++) rows.push(kind === 3 ? (x + y) % 200 : colorOf(x, y, i));
  }
  let packed = deflateSync(Buffer.from(rows));
  if (fault === 'sum') packed[packed.length - 2] ^= 255;
  if (fault === 'none') packed = packed.subarray(0, -4);
  const half = Math.floor(packed.length / 2);
  const palette = Buffer.from(Array.from({ length: 768 }, (_, i) => 40 + Math.floor(i / 3) * (i % 3 + 1) % 200));
  const buffer = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', Buffer.from([0, 0, 0, across, 0, 0, 0, down, 8, kind, 0, 0, Number(rounds)])), ...kind === 3 ? [chunk('PLTE', palette)] : [],
    chunk('IDAT', packed.subarray(0, half), fault === 'part'), chunk('IDAT', packed.subarray(half)), ...fault === 'none' ? [] : [chunk('IEND', Buffer.alloc(0))]]);
  return { name: 'a.png', mimeType: 'image/png', buffer };
}
const samples = [['sum'], ['sum', { kind: 6 }], ['sum', { kind: 3 }], ['sum', { rounds: true }], ['none'], ['part', { kind: 6 }]];
const good = (result) => { assert.equal(result.error, undefined); return result; };
const readsPNG = {
  tool: 'image-convert', name: 'a PNG with all of its pixels and a wrong checksum is shown with every row', timeout,
  async run({ open }) {
    const session = await open({ plainHttp: true }), faults = [];
    for (const [fault, options] of samples) {
      const about = `${fault} ${JSON.stringify(options ?? {})}`, sound = pngFile('', options), wanted = pixelData(sound.buffer);
      const result = await session.runTool('image-convert', { files: pngFile(fault, options), format: 'PNG' });
      if (result.error || result.note || !pixelData(result.files[0].bytes).equals(wanted)) faults.push(`${about}: ${result.error ?? result.note ?? 'other pixels'}`);
    }
    assert.deepEqual(faults, []);
    // What is really missing is still named.
    const cut = pngFile('sum');
    cut.buffer = cut.buffer.subarray(0, -400);
    assert.match(good(await session.runTool('image-convert', { files: cut })).note, /cut off or damaged, so a part of the picture is missing/);
  },
};
const printsPNG = {
  tool: 'images-to-pdf', name: 'a PNG with all of its pixels and a wrong checksum is whole in a PDF', timeout,
  async run({ open }) {
    const session = await open({ plainHttp: true }), faults = [], sound = pngFile('');
    for (const [fault, options] of [['sum'], ['none']]) {
      const about = fault;
      const { files: [pdf] } = good(await session.runTool('images-to-pdf', { files: pngFile(fault, options) })), { files: [other] } = good(await session.runTool('images-to-pdf', { files: sound }));
      if (difference(render(pdf.bytes), render(other.bytes)) > .001) faults.push(`${about}: the PDF is different`);
      const cover = await session.runTool('markdown-to-pdf', { input: 'Text', watermarkImage: pngFile(fault, options) });
      const same = await session.runTool('markdown-to-pdf', { input: 'Text', watermarkImage: sound });
      if (cover.error || difference(render(cover.files[0].bytes), render(same.files[0].bytes)) > .001) faults.push(`${about}: ${cover.error ?? 'the watermark is different'}`);
    }
    assert.deepEqual(faults, []);
  },
};
const studioPNG = {
  tool: 'image-editor', name: 'the Image Editor opens a PNG with a wrong checksum with every row', timeout,
  async run({ open }) {
    const it = await editor(open, null);
    for (const [fault, options] of samples) {
      await it.open(pngFile(fault, options));
      assert.doesNotMatch(await it.status(), /cut off/);
      assert.ok((await it.out()).bytes.equals(pixelData(pngFile('', options).buffer)), `${fault} ${JSON.stringify(options ?? {})}`);
    }
    it.clean();
  },
};
const bioPictures = {
  tool: 'link-in-bio-generator', name: 'pictures in the page are written so that every browser shows them whole', timeout,
  async run({ open }) {
    const session = await open({ plainHttp: true });
    const { files: [made] } = good(await session.runTool('link-in-bio-generator', { logoImage: pngFile('sum'), backgroundImage: pngFile('part') }));
    const links = [...Buffer.from(made.bytes).toString().matchAll(/data:image\/png;base64,([\w+/=]+)/g)].map(([, data]) => Buffer.from(data, 'base64'));
    assert.equal(links.length, 2);
    for (const link of links) assert.ok(pixelData(link).equals(pixelData(pngFile('').buffer)));
    const { files: [other] } = good(await session.runTool('link-in-bio-generator', { logoImage: styledFile('padding', 1000) })), svg = Buffer.from(/data:image\/svg\+xml;base64,([\w+/=]+)/.exec(Buffer.from(other.bytes).toString())[1], 'base64').toString();
    assert.ok(await different(session.page, 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 100 100">${styled.padding[1]}</svg>`), 'data:image/svg+xml,' + encodeURIComponent(svg)) < 150);
  },
};
// ---- SVG files with a padding, a border or a transform on the svg element
const inner = '<rect width="100" height="100" fill="#c00"/><circle cx="50" cy="50" r="30" fill="#fc0"/>';
// Each is a style of a drawing of 100 by 100 units, whose lengths are for a picture of 100 pixels, and the same as shapes.
const styled = {
  padding: ['padding:10px', `<svg x="10" y="10" width="100" height="100" viewBox="0 0 100 100">${inner}</svg>`],
  border: ['border:8px solid #00c', `<rect width="116" height="116" fill="#00c"/><svg x="8" y="8" width="100" height="100" viewBox="0 0 100 100">${inner}</svg>`],
  transform: ['transform:translate(20px,10px) scale(.5);transform-origin:20px 40px', `<g transform="translate(20 10) translate(20 40) scale(.5) translate(-20 -40)">${inner}</g>`],
  'round corners': ['background:#0a0;border-radius:30px;padding:10px', `<rect width="120" height="120" rx="30" fill="#0a0"/><svg x="10" y="10" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" rx="20" fill="#c00"/><circle cx="50" cy="50" r="30" fill="#fc0"/></svg>`],
};
const sizes = [1000, 20000];
const larger = (css, by) => css.replace(/(\d+)px/g, (_, value) => value * by + 'px');
const styledFile = (name, side, isRule) => {
  const css = larger(styled[name][0], side / 100);
  return svgFile(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${side}" height="${side}"${isRule ? '' : ` style="${css}"`}>${isRule ? `<style>.x{fill:red}svg{${css}}</style>` : ''}${inner}</svg>`);
};
// The shares of pixels that clearly differ, on white and with both at 100 by 100 pixels
const beside = (page, bytes, name, isPreview) => different(page, 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 100 100">${styled[name][1]}</svg>`), 'data:image/png;base64,' + Buffer.from(bytes).toString('base64'), { isPreview });
const drawsSVG = name => ({
  tool: 'svg-to-png', name: `an SVG file with this on its svg element is drawn at every size: ${name}`, timeout,
  async run({ open }) {
    const session = await open({ plainHttp: true }), faults = [];
    for (const side of sizes) {
      const file = styledFile(name, side, side === 1000);
      for (const [tool, values] of [...side < 5000 ? [['svg-to-png', {}]] : [], ['image-resize', { width: 200, height: 200 }], ...side === 1000 ? [['images-to-pdf', {}]] : []]) {
        const { files: [made] } = good(await session.runTool(tool, { files: file, ...values }, { timeout }));
        let { bytes } = made;
        if (tool === 'images-to-pdf') {
          const plain = svgFile(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${side}" height="${side}">${styled[name][1]}</svg>`), { files: [other] } = good(await session.runTool(tool, { files: plain }));
          const share = difference(render(bytes), render(other.bytes));
          if (share > .02) faults.push(`${name}, ${side} pixels: ${share} of the PDF is different`);
          continue;
        }
        const count = await beside(session.page, bytes, name);
        if (count > 150) faults.push(`${name}, ${side} pixels: ${count} pixels are different with ${tool}`);
      }
    }
    assert.deepEqual(faults, []);
  },
});
const studioSVG = {
  tool: 'image-editor', name: 'the Image Editor draws an SVG file with padding or a border on its svg element', timeout,
  async run({ open }) {
    const it = await editor(open, null), faults = [];
    for (const name of ['padding', 'round corners']) {
      const side = 20000;
      await it.open(styledFile(name, side));
      const link = await it.page.evaluate(() => document.querySelector('[data-stage]').toDataURL());
      const count = await beside(it.page, Buffer.from(link.split(',')[1], 'base64'), name, true);
      if (count > 500) faults.push(`${name}, ${side} pixels: ${count} pixels are different`);
    }
    assert.deepEqual(faults, []);
    it.clean();
  },
};
// Several short checks, so that they can run beside each other
const inParts = (list, size, make) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => make(list.slice(i * size, (i + 1) * size)));
export const checks = [
  ...inParts(Object.entries(crowded), 5, crowdCheck),
  readsPNG,
  printsPNG,
  studioPNG,
  bioPictures,
  ...Object.keys(styled).map(drawsSVG),
  studioSVG,
  ...inParts(Object.entries(round), 4, roundCheck),
];
