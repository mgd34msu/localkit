// Settings of Markdown texts, addresses in Markdown, Mermaid names, notes and messages, low PDF pages, and files that open late.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { numberedPages, textPdf } from '../pdf-samples.mjs';
import { qpdfCheck } from '../pdf-read.mjs';

const pdf = (name, buffer) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(buffer) });
const timeout = 240000;
async function run(session, tool, values) {
  const result = await session.runTool(tool, values, { timeout: 120000 });
  assert.equal(result.error, undefined, `${tool}: ${result.error}`);
  return result;
}
function inFolder(work) {
  const folder = mkdtempSync(join(tmpdir(), 'localkit-documents-text-'));
  try { return work(folder); } finally { rmSync(folder, { recursive: true }); }
}
const locked = () => pdf('locked.pdf', inFolder((folder) => {
  writeFileSync(join(folder, 'in.pdf'), textPdf(numberedPages(2)));
  execFileSync('qpdf', ['--encrypt', '--user-password=abc', '--owner-password=boss', '--bits=256', '--', join(folder, 'in.pdf'), join(folder, 'out.pdf')], { stdio: 'pipe' });
  return readFileSync(join(folder, 'out.pdf'));
}));
const lowPdf = async (heights) => {
  const document = await PDFDocument.create();
  for (const height of heights) document.addPage([200, height]);
  return document.save();
};
// The words of each page with their upper and lower end, from the top of the page.
const wordPlaces = (bytes) => execFileSync('pdftotext', ['-bbox', '-', '-'], { input: bytes }).toString().split('<page ').slice(1).map((page) => ({
  height: Number(/height="([\d.]+)"/.exec(page)[1]),
  words: [...page.matchAll(/yMin="([\d.-]+)" xMax="[\d.-]+" yMax="([\d.-]+)">([^<]*)</g)].map(([, top, bottom, text]) => ({ text, middle: (Number(top) + Number(bottom)) / 2 })),
}));
// Each word can be seen, and the header stands above the footer.
function onPages(bytes, header, footer) {
  const pages = wordPlaces(bytes);
  for (const { height, words: found } of pages) {
    const [top, bottom] = [header, footer].map((wanted) => wanted && (found.find(({ text }) => text === wanted) || assert.fail(`${wanted} is missing on the page ${height} points high`)));
    for (const { text, middle } of found) assert.ok(middle > 0 && middle < height, `${text} at ${middle} on ${height}`);
    if (top && bottom) assert.ok(top.middle < bottom.middle - 2, `${height}: ${top.middle} and ${bottom.middle}`);
  }
  return pages;
}
const status = (page) => page.locator('#tool-widget [role=status]').first().textContent();
const says = (page, pattern) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#tool-widget [role=status]')?.textContent), pattern.source, { timeout: 60000 })
  .catch(async () => assert.fail(`Expected ${pattern}, but the status line says: ${await status(page)}`));
// A file whose name begins with "slow" is read only after finish().
const slowFiles = () => {
  const read = Blob.prototype.arrayBuffer, wait = new Promise((resolve) => { window.finish = resolve; });
  Blob.prototype.arrayBuffer = async function arrayBuffer() {
    if (/^slow/.test(this.name || '')) await wait;
    return read.call(this);
  };
};

export const checks = [
  {
    tool: 'markdown-to-html', name: 'settings that end with three dots do not take the text after them along',
    async run({ open }) {
      const session = await open();
      const shown = (await run(session, 'markdown-to-html', { input: '---\ntitle: X\n...\n# Intro\n\nNote: all good\n\n---\n\nmore text\n' })).text;
      for (const part of ['Intro</h1>', 'Note: all good', '<hr', 'more text']) assert.ok(shown.includes(part), `${part} is missing in ${shown}`);
      assert.ok(!shown.includes('title: X'), shown);
    },
  },
  {
    tool: 'html-to-markdown', name: 'web addresses in a link with other elements, and in brackets, come back as they were',
    async run({ open }) {
      const session = await open();
      for (const [html, address, text] of [
        ['<p><a href="https://web.archive.org/web/*/example.com/*"><span>https://web.archive.org/web/*/example.com/*</span></a></p>', 'https://web.archive.org/web/*/example.com/*'],
        ['<p><a href="https://e.com/_next_/x"><span>https://e.com/_next_/x</span></a></p>', 'https://e.com/_next_/x'],
        ['<p>[https://example.com]</p>', 'https://example.com', '[https://example.com]'],
        ['<p>See https://e.com/snake_case_name now</p>', 'https://e.com/snake_case_name', 'See https://e.com/snake_case_name now'],
      ]) {
        const { text: markdown } = await run(session, 'html-to-markdown', { input: html });
        const { text: shown } = await run(session, 'markdown-to-html', { input: markdown });
        assert.deepEqual([...shown.matchAll(/href="([^"]*)"/g)].map(([, link]) => link), [address], markdown);
        assert.equal(shown.replace(/<[^>]+>/g, '').trim(), text || address, markdown);
      }
    },
  },
  {
    tool: 'html-to-markdown', name: 'a link that ends with a backslash stays a link in bold text, and a hidden checkbox is no task',
    async run({ open }) {
      const session = await open();
      const markdownOf = async (input) => (await run(session, 'html-to-markdown', { input })).text.trim();
      for (const tag of ['b', 'em']) {
        const markdown = await markdownOf(`<p>Open <${tag}><a href="https://e.com/d">C:\\Temp\\</a></${tag}></p>`);
        const { text } = await run(session, 'markdown-to-html', { input: markdown });
        assert.match(text, /<a href="https:\/\/e\.com\/d"[^>]*>C:\\Temp\\<\/a>/, markdown);
      }
      // A bracket that the text holds still gets its backslashes.
      assert.equal((await run(session, 'markdown-to-html', { input: await markdownOf('<p><b>a](b) c</b></p>') })).text.replace(/<[^>]+>/g, '').trim(), 'a](b) c');
      assert.equal(await markdownOf('<ul><li><input type="checkbox" id="q" hidden><label for="q">Question</label><p>Answer</p></li></ul>'), '*   Question\n    \n    Answer');
      for (const style of ['display:none', 'color: red; visibility : hidden ;']) assert.equal(await markdownOf(`<p>Text <input type="checkbox" style="${style}">more</p>`), 'Text more');
      assert.equal(await markdownOf('<ul><li><input type="checkbox" checked style="display:inline"> done</li></ul>'), '*   [x] done');
    },
  },
  {
    tool: 'mermaid-studio', name: 'type names in angle brackets and every > stay readable, and nothing is struck through', timeout,
    async run({ open }) {
      const session = await open();
      for (const [input, names] of [
        ['classDiagram\n class Shop {\n  +get(x: List<S>) int\n  +put(List<U> a, B b) void\n }', ['List<S>', 'List<U>']],
        ['flowchart LR\n A["Stream<S> then more"] --> B["Map<B, S> x"]', ['Stream<S> then more', 'Map<B, S> x']],
        ['---\ntitle: a > b\n---\nflowchart LR\n A{"amount > 100?"} -->|x => y| B[Menu > File] -- c >= d --> C(["e -> f"]) --> D>flag g > h]\n subgraph "s > t"\n  E["<b>u > v</b> w"]\n end',
          ['a > b', 'amount > 100?', 'x => y', 'Menu > File', 'c >= d', 'e -> f', 'flag g > h', 's > t', 'u > v w']],
      ]) {
        const { files } = await run(session, 'mermaid-studio', { input });
        const svg = files.find(({ name }) => name.endsWith('.svg')).bytes.toString();
        const text = svg.replace(/<style[^]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replace(/\s+/g, ' ');
        for (const name of names) assert.ok(text.replaceAll(' ', '').includes(name.replaceAll(' ', '')), `${name} is missing in ${text}`);
        assert.doesNotMatch(svg.replace(/<style[^]*?<\/style>/g, ''), /line-through|text-decoration:\s*underline|<(s|u|strike)[ >]/);
      }
    },
  },
  {
    tool: 'pdf-editor', name: 'after redacting a protected PDF, the note about the missing password is there once', timeout,
    async run({ open }) {
      const session = await open();
      for (const tool of ['pdf-redact', 'pdf-editor', 'pdf-studio']) {
        const { note } = await run(session, tool, { files: locked(), password: 'abc', ...(tool === 'pdf-redact' ? {} : { action: 'Redact' }), x: 10, y: 10, width: 200, height: 100 });
        assert.equal(note.split('The new file has no password.').length - 1, 1, `${tool}: ${note}`);
      }
    },
  },
  {
    tool: 'salary-calculator', name: 'without weekly hours the other pays are shown, and a message names the field',
    async run({ open }) {
      const session = await open();
      const { stats, note } = await run(session, 'salary-calculator', { per: 'Year', hourly: 52000, hours: 0, weeks: 52 });
      const shown = JSON.stringify(stats);
      assert.match(shown, /52,?000/);
      assert.match(shown, /1,?000/);
      assert.match(note, /Weekly hours/);
      const { error } = await session.runTool('cpc-calculator', { clicks: 0 });
      assert.equal(error, 'Enter a number above 0 for Clicks.');
    },
  },
  {
    tool: 'text-suite', name: 'comments in the settings of a text are not in the outline, also after typing',
    async run({ open }) {
      const session = await open(), page = await session.openTool('text-suite');
      const outline = (wanted) => page.waitForFunction((text) => document.querySelector('#tool-widget [data-outline]').innerText.replace(/\s+/g, ' ').trim() === text, wanted, { timeout: 20000 })
        .catch(async () => assert.fail(`The outline shows: ${await page.locator('[data-outline]').innerText()}`));
      await page.locator('[data-editor]').fill('---\n# my comment\ntitle: X\n---\n# Real\n');
      await outline('H1 · Real');
      await page.locator('[data-editor]').press('Control+End');
      await page.keyboard.type('## Next\n');
      await outline('H1 · Real H2 · Next');
      await page.locator('[data-outline] button').last().click();
      assert.equal(await page.locator('[data-editor]').evaluate((field) => field.value.slice(0, field.selectionStart).split('\n').length), 6);
    },
  },
  {
    tool: 'word-counter', name: 'a long text with an @ and many dots is pasted without a wait',
    async run({ open }) {
      const session = await open(), page = await session.openTool('word-counter');
      const took = await page.evaluate(() => {
        const data = new DataTransfer();
        data.setData('text/plain', 'a@' + 'b.'.repeat(50000) + '@');
        const start = performance.now();
        document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
        return performance.now() - start;
      });
      assert.ok(took < 1000, `${Math.round(took)} ms`);
    },
  },
  {
    tool: 'pdf-suite', name: 'header, footer and page numbers can be seen on low pages', timeout,
    async run({ open }) {
      const session = await open(), page = await session.openTool('pdf-suite');
      await page.locator('[data-open]').setInputFiles(pdf('low.pdf', await lowPdf([20, 30, 50, 792])));
      await says(page, /^Loaded low\.pdf/);
      for (const [name, text] of [['header', 'Head'], ['footer', 'Foot']]) await page.locator(`[data-stamp-${name}]`).fill(text);
      await page.locator('[data-stamp-numbers]').check();
      await page.locator('[data-export]').first().click();
      await page.waitForFunction(() => document.querySelector('[data-export-result] a'), null, { timeout: 60000 });
      const bytes = Buffer.from(await page.locator('[data-export-result] a').first().evaluate(async (node) => btoa(String.fromCharCode(...new Uint8Array(await (await fetch(node.href)).arrayBuffer())))), 'base64');
      qpdfCheck(bytes);
      onPages(bytes, 'Head', 'Foot');
    },
  },
  {
    tool: 'pdf-header-footer', name: 'headers, footers, page numbers and Bates stamps of the PDF tools fit on low pages', timeout,
    async run({ open }) {
      const session = await open(), files = pdf('low.pdf', await lowPdf([20, 30, 50, 792]));
      const pages = async (tool, values, ...wanted) => onPages((await run(session, tool, { files, ...values })).files[0].bytes, ...wanted);
      const usual = (await pages('pdf-header-footer', { header: 'Head', footer: 'Foot' }, 'Head', 'Foot')).at(-1).words;
      assert.deepEqual(usual.map(({ text, middle }) => [text, Math.round(middle)]), [['Head', 32], ['Foot', 764]]);
      await pages('pdf-header-footer', { header: 'A rather long header for this small page', footer: 'and a footer of several words too' }, 'rather', 'several');
      for (const tool of ['pdf-page-numbers', 'pdf-bates']) for (const { height, words: found } of await pages(tool, {})) assert.equal(found.length, 1, `${tool} on ${height}`);
    },
  },
  {
    tool: 'pdf-suite', name: 'a page or header added while a file is still being read is not lost', timeout,
    async run({ open }) {
      const session = await open({ init: slowFiles });
      const large = pdf('large.pdf', textPdf(numberedPages(400))), slow = pdf('slow.pdf', textPdf(numberedPages(3)));
      for (const change of ['page', 'header']) {
        const page = await session.openTool('pdf-suite');
        await page.reload();
        await page.locator('[data-open]').setInputFiles(large);
        await says(page, /^Loaded large\.pdf/);
        await page.locator('[data-open]').setInputFiles(slow);
        await says(page, /^Loading/);
        // The file arrives before the new page is ready.
        await page.evaluate((what) => {
          if (what === 'page') document.querySelector('[data-add-blank]').click();
          else Object.assign(document.querySelector('[data-stamp-header]'), { value: 'Mine' }).dispatchEvent(new Event('input', { bubbles: true }));
          setTimeout(window.finish, 20);
        }, change);
        await says(page, /^slow\.pdf was not opened, because you changed the document in the meantime\./);
        assert.equal(await page.locator('[data-page-grid] .page-card').count(), change === 'page' ? 401 : 400);
        assert.equal(await page.locator('[data-stamp-header]').inputValue(), change === 'page' ? '' : 'Mine');
      }
    },
  },
];
