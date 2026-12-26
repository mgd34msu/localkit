// Markdown with pictures of millions of characters in the text, and Mermaid diagrams with many empty lines.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js';
import { exportedFile } from '../browser.mjs';

// A PNG of noise, which no packing makes smaller: 4 characters in a data: address for every 3 bytes of its points.
function noisePNG(side) {
  const row = side * 3 + 1, points = randomBytes(row * side);
  for (let y = 0; y < side; y++) points[y * row] = 0;
  const chunk = (type, data) => {
    const bytes = Buffer.concat([Buffer.from(type), data]), framed = Buffer.alloc(bytes.length + 8);
    framed.writeUInt32BE(data.length);
    bytes.copy(framed, 4);
    framed.writeUInt32BE(crc32(bytes), bytes.length + 4);
    return framed;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(side, 0); head.writeUInt32BE(side, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(points, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}
// 9 million characters. A Markdown tool of 1.2.0 took about 8 million.
const SIDE = 1500, picture = noisePNG(SIDE), address = 'data:image/png;base64,' + picture.toString('base64');
const small = 'data:image/png;base64,' + noisePNG(60).toString('base64');
const markdown = `# Sea\n\nOne ![first](${address}) and [a link](https://example.org/).\n\n![second][kept]\n\n<img src="${small}" alt="third">\n\n## Sky\n\n[kept]: ${small}\n`;

// The fields and the long text results stay unseen: WebKit alone needs half a minute to set one line of 9 million
// characters in a text box that shows.
const unseen = page => page.addStyleTag({ content: '#tool-form textarea, #result .text-output, [data-editor] { display: none !important }' });
const put = (field, text) => field.evaluate((box, value) => {
  box.value = value;
  box.dispatchEvent(new InputEvent('input', { bubbles: true }));
}, text);
async function run(session, id, values) {
  const page = await session.openTool(id);
  await unseen(page);
  for (const [name, value] of Object.entries(values)) await put(page.locator(`#tool-form [name="${name}"]`), value);
  await page.locator('#tool-form button[type=submit]').evaluate(button => button.click());
  await page.locator('#result .error, #result .download-link, #result .text-output').first().waitFor({ state: 'attached' });
  assert.equal(await page.locator('#result .error').count() && await page.locator('#result .error').textContent(), 0, id);
  return page;
}
const shown = images => images.evaluateAll(async list => {
  await Promise.all(list.map(image => image.decode()));
  return list.map(image => [image.alt, image.naturalWidth, image.src.length]);
});
const download = async page => {
  const base64 = await page.locator('#result a.download-link').first().evaluate(async link => {
    const blob = await (await fetch(link.href)).blob();
    return new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(',')[1]); reader.readAsDataURL(blob); });
  });
  return Buffer.from(base64, 'base64');
};
async function entries(bytes) {
  const found = {}, zip = new ZipReader(new Uint8ArrayReader(new Uint8Array(bytes)));
  for (const entry of await zip.getEntries()) found[entry.filename] = Buffer.from(await entry.getData(new Uint8ArrayWriter()));
  await zip.close();
  return found;
}

export const checks = [
  {
    tool: 'markdown-preview',
    name: 'pictures of 9 million characters are shown, also as a reference link and in HTML',
    async run({ open }) {
      const page = await run(await open(), 'markdown-preview', { input: markdown });
      assert.deepEqual(await shown(page.locator('#result img')), [['first', SIDE, address.length], ['second', 60, small.length], ['third', 60, small.length]]);
    },
  },
  {
    tool: 'markdown-to-docx',
    name: 'a Word document and a list of links are made of a text with large pictures',
    async run({ open }) {
      const session = await open();
      const page = await run(session, 'markdown-to-docx', { input: markdown });
      const xml = (await entries(await download(page)))['word/document.xml'].toString();
      assert.match(xml, /Sea[\s\S]*One [\s\S]*first[\s\S]*second[\s\S]*third[\s\S]*Sky/);
      const links = await run(session, 'markdown-link-extractor', { input: `[a](https://example.org/) [b](${address})` });
      // The box shows a million characters at a time.
      const more = links.locator('[data-hidden-part] button');
      while (await more.count()) await more.evaluate(button => button.click());
      assert.deepEqual(await links.locator('#result .text-output').evaluate(box => [box.textContent.split('\n')[0], box.textContent.length]), ['a\thttps://example.org/', 'a\thttps://example.org/\nb\t'.length + address.length]);
    },
  },
  {
    tool: 'epub-builder',
    name: 'a book holds a large picture byte for byte',
    async run({ open }) {
      const page = await run(await open(), 'epub-builder', { chapters: `# One\n\n![sea](${address})\n` });
      const book = await entries(await download(page));
      assert.ok(book['OEBPS/images/picture1.png'].equals(picture));
      assert.match(book['OEBPS/chap1.xhtml'].toString(), /<img src="images\/picture1\.png" alt="sea"/);
    },
  },
  {
    tool: 'markdown-to-pdf',
    name: 'a PDF holds a large picture',
    async run({ open, fixtures }) {
      const page = await run(await open(), 'markdown-to-pdf', { input: `# Sea\n\n![sea](${address})\n` });
      const path = join(await fixtures(), 'picture.pdf');
      writeFileSync(path, await download(page));
      const rows = execFileSync('pdfimages', ['-list', path]).toString().split('\n').map(line => line.trim().split(/\s+/)).filter(row => row[2] === 'image');
      rmSync(path);
      assert.deepEqual(rows.map(row => [row[3], row[4]]), [[String(SIDE), String(SIDE)]]);
    },
  },
  {
    tool: 'text-suite',
    name: 'Text Studio shows a large picture beside the text and saves it in the page',
    async run({ open }) {
      const page = await (await open()).openTool('text-suite');
      const editor = page.locator('[data-editor]');
      await editor.waitFor();
      await unseen(page);
      await put(editor, `# Sea\n\n![sea](${address})\n\nlast line`);
      await page.locator('[data-mode-split]').evaluate(button => button.click());
      const image = page.locator('[data-preview-view] img');
      await image.waitFor({ state: 'attached' });
      assert.deepEqual(await shown(image), [['sea', SIDE, address.length]]);
      // A further change of the text shows as well.
      await put(editor, `# Sea\n\n![sea](${address})\n\nlast line typed`);
      await page.waitForFunction(() => document.querySelector('[data-preview-view]').textContent.includes('last line typed'));
      const file = await exportedFile(page, () => page.locator('[data-menu-action="save:html"]').first().evaluate(button => button.click()));
      assert.ok(file.bytes.includes(`<img src="${address}" alt="sea">`));
    },
  },
  {
    tool: 'mermaid-studio',
    name: 'tens of thousands of empty lines take no time, and the diagram is the same',
    async run({ open }) {
      const session = await open();
      const words = async input => {
        const result = await session.runTool('mermaid-studio', { input });
        assert.equal(result.error, undefined);
        return session.page.locator('#result svg text').allTextContents();
      };
      // Lines of spaces in a flowchart, and empty ones in a radar chart, took Mermaid many seconds.
      const flow = ['flowchart LR', '  A[Files] --> B{Valid?}', '  B -->|yes| C[Process]'], radar = ['radar-beta', '  axis m["Math"], s["Science"], e["English"]', '  curve a["Alice"]{85, 90, 80}'];
      for (const [[head, ...rest], filler] of [[flow, '    \n'.repeat(8000)], [radar, '\n'.repeat(40000)]]) {
        const plain = await words([head, ...rest].join('\n'));
        assert.deepEqual(await words(`${head}\n${filler}${rest.join(`\n${filler.slice(0, 500)}`)}`), plain);
      }
      const gap = '\n'.repeat(300);
      const wrong = await session.runTool('mermaid-studio', { input: `%% a comment\n\nflowchart LR\n${gap}  A --> B\n  B -->|| C` });
      assert.match(wrong.error, /Parse error on line 305:/);
    },
  },
];
