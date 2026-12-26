// Shown Markdown and HTML documents, and the Markdown and HTML tools.
import assert from 'node:assert/strict';
import { fillText, processorTime } from '../browser.mjs';
import { BlobReader, BlobWriter, TextReader, TextWriter, ZipReader, ZipWriter } from '@zip.js/zip.js';

const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const picture = `data:image/png;base64,${pixel}`;
const link = (tool, input) => `/#/tool/${tool}?d=${Buffer.from(JSON.stringify({ input })).toString('base64url')}`;
const upload = (name, contents, mimeType = 'text/plain') => ({ name, mimeType, buffer: Buffer.from(contents) });
const text = (result, name) => result.files.find((file) => file.name === name).bytes.toString();
const view = '.shown-document, .prose-preview, [data-preview-view]';

async function openLink(session, tool, input) {
  await session.page.goto('about:blank');
  await session.page.goto(session.origin + link(tool, input));
  await session.page.waitForSelector('#result .prose-preview');
  return session.page;
}
async function preview(session, input) {
  const page = await session.openTool('text-suite');
  await fillText(page.locator('[data-editor]'), input);
  await page.locator('[data-mode-preview]').click();
  await page.waitForFunction(() => document.querySelector('[data-preview-view]').childElementCount > 0);
  return page;
}
async function zip(entries) {
  const writer = new ZipWriter(new BlobWriter());
  for (const [name, content] of Object.entries(entries)) {
    await writer.add(name, typeof content === 'string' ? new TextReader(content) : new BlobReader(new Blob([content])));
  }
  return Buffer.from(await (await writer.close()).arrayBuffer());
}
async function unzip(bytes, name) {
  const reader = new ZipReader(new BlobReader(new Blob([bytes])));
  return (await reader.getEntries()).find((entry) => entry.filename === name).getData(new TextWriter());
}
const chapter = (body, head = '<title>x</title>') =>
  `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head>${head}</head><body>${body}</body></html>`;
const book = async (head) => ({
  name: 'book.epub',
  mimeType: 'application/epub+zip',
  buffer: await zip({
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>',
    'OEBPS/book.opf': `<package xmlns="http://www.idpf.org/2007/opf"><manifest>
      <item id="a" href="text/one.xhtml" media-type="application/xhtml+xml"/><item id="b" href="text/chapter%20two.xhtml" media-type="application/xhtml+xml"/>
      <item id="p" href="images/pic.png" media-type="image/png"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>`,
    'OEBPS/text/one.xhtml': chapter(
      `<h1>One</h1><p>Alpha<a href="#fn1" id="r">1</a> <a href="chapter%20two.xhtml#deep">Two</a> <a href="chapter%20two.xhtml">Start of two</a> <a href="missing.xhtml">Gone</a></p>
      <img src="../images/pic.png" alt="pic"/><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1 1"><image width="1" height="1" xlink:href="../images/pic.png"/></svg>
      <p style="height:3000px"><br/></p>${'<p>filler</p>'.repeat(120)}<p id="fn1">Note text</p><style>button{visibility:hidden}</style>`,
      head,
    ),
    'OEBPS/text/chapter two.xhtml': chapter(`<p>5 * 3 = 15 &amp; &lt;br&gt; &amp;amp; snake_case_name [1].</p>${'<p>more</p>'.repeat(120)}<p id="deep">Deep</p>`),
    'OEBPS/images/pic.png': Buffer.from(pixel, 'base64'),
  }),
});
const visible = (locator) => locator.evaluate((node) => { const box = node.getBoundingClientRect(); return box.top >= 0 && box.top < innerHeight; });

export const checks = [
  {
    tool: 'markdown-preview',
    name: 'LK-016 a button inside a document runs no action of the app',
    async run({ open }) {
      const session = await open();
      await session.runTool('json-formatter', { input: '{"a":1}' });
      await session.page.waitForFunction(() => localStorage.getItem('localkit:your-files')?.includes('json-formatter'));
      const requests = [];
      await session.page.route('**/api/server', (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        requests.push(route.request().postData());
        return route.fulfill({ json: { ok: true } });
      });
      const page = await openLink(session, 'markdown-preview', '<button class="camera-intake" data-action="clear-gallery">Loading, click to continue</button>\n\n'
        + '<input data-server-password value="chosen-by-link"><button data-action="server-set-password">Set</button> <b data-path="$.a" data-action="server-clear-password">Clear</b>');
      await page.mouse.click(300, 600);
      for (const word of ['Loading', 'Set', 'Clear']) await page.locator('.prose-preview').getByText(word).first().click();
      assert.equal(await page.locator('.prose-preview').locator('button, input, textarea, [class="camera-intake"], [data-action]').count(), 0);
      assert.deepEqual(requests, []);
      assert.deepEqual(session.log.filter((line) => line.startsWith('dialog')), []);
      assert.match(await page.evaluate(() => localStorage.getItem('localkit:your-files')), /json-formatter/);
    },
  },
  {
    tool: 'markdown-preview',
    name: 'LK-016 the click handler ignores elements with app attributes inside any shown document',
    async run({ open }) {
      const session = await open();
      await session.runTool('json-formatter', { input: '{"a":1}' });
      await session.page.waitForFunction(() => localStorage.getItem('localkit:your-files')?.includes('json-formatter'));
      const before = await session.page.evaluate(() => localStorage.getItem('localkit:your-files'));
      const page = await openLink(session, 'markdown-preview', 'Text');
      await page.locator('.prose-preview').evaluate((node) => {
        node.innerHTML = '<button data-action="clear-gallery">x</button><a href="/elsewhere">y</a>';
      });
      await page.locator('.prose-preview button').click();
      await page.locator('.prose-preview a').click();
      await page.waitForTimeout(200);
      assert.match(page.url(), /#\/tool\/markdown-preview/);
      assert.ok((await page.evaluate(() => localStorage.getItem('localkit:your-files'))).includes(JSON.parse(before)[0].id));
    },
  },
  {
    tool: 'gallery',
    name: 'LK-016 clearing Your Files and changing the server password ask first',
    async run({ open }) {
      const session = await open({ dialogs: 'dismiss' });
      await session.runTool('json-formatter', { input: '{"a":1}' });
      const { page } = session, posts = [];
      await page.waitForFunction(() => localStorage.getItem('localkit:your-files')?.includes('json-formatter'));
      await page.route('**/api/server', (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        posts.push(route.request().postData());
        return route.fulfill({ json: { ok: true } });
      });
      await page.goto(session.origin + '/#/gallery');
      await page.locator('[data-action="clear-gallery"]').click();
      assert.match(session.log.join('\n'), /dialog confirm: Delete .* in Your Files\?/);
      assert.match(await page.evaluate(() => localStorage.getItem('localkit:your-files')), /json-formatter/);
      await page.evaluate(() => { document.querySelector('#main').innerHTML = '<input data-server-password value="long enough"><button data-action="server-set-password">a</button><button data-action="server-clear-password">b</button>'; });
      await page.locator('[data-action="server-set-password"]').click();
      await page.locator('[data-action="server-clear-password"]').click();
      assert.deepEqual(posts, []);
      assert.equal(session.log.filter((line) => /server password/.test(line)).length, 2);
      await page.evaluate(() => { document.querySelector('#main').innerHTML = '<button data-action="delete-storage-key" data-key="localkit:your-files">c</button>'; });
      await page.locator('[data-action="delete-storage-key"]').click();
      assert.match(session.log.join('\n'), /Delete everything stored under "your-files"/);
      assert.match(await page.evaluate(() => localStorage.getItem('localkit:your-files')), /json-formatter/);
    },
  },
  {
    tool: 'markdown-to-html',
    name: 'LK-132 downloaded HTML keeps pictures, and the preview names those it cannot show',
    async run({ open }) {
      const session = await open();
      const input = `# T\n\n![logo](logo.png)\n\n![web](https://example.com/a.png)\n\n![inside](${picture})\n\n<img src="b.png" srcset="b2.png 2x" alt="both">`;
      for (const tool of ['markdown-to-html', 'markdown-preview', 'markdown-editor']) {
        const result = await session.runTool(tool, { input });
        const file = text(result, 'document.html');
        for (const tag of ['<img src="logo.png" alt="logo">', '<img src="https://example.com/a.png" alt="web">', `<img src="${picture}" alt="inside">`, 'srcset="b2.png 2x"']) assert.ok(file.includes(tag), tag);
        const shown = session.page.locator('.prose-preview');
        assert.deepEqual(await shown.locator('img').evaluateAll((nodes) => nodes.map((node) => node.src)), [picture]);
        assert.match(await shown.innerText(), /logo[\s\S]*web[\s\S]*both/);
      }
      assert.deepEqual(session.log.filter((line) => /Content[- ]Security|404|requestfailed/.test(line)), []);
    },
  },
  {
    tool: 'strip-html-tags',
    name: 'LK-239 separates paragraphs, list items and cells and leaves out code',
    async run({ open }) {
      const session = await open();
      const strip = async (input) => (await session.runTool('strip-html-tags', { input })).text;
      assert.equal(await strip('<p>Hello</p><p>World</p><ul><li>a</li><li>b</li></ul>Line<br>two<script>var x=1</script><style>p{}</style>'), 'Hello\n\nWorld\n\na\nb\nLine\ntwo');
      assert.equal(await strip('<table><tr><td>1</td><td>2</td></tr><tr><td>3</td><td></td></tr></table>'), '1\t2\n3');
      assert.equal(await strip('Hello <b>big</b>\n  world &amp; co\n\nend'), 'Hello big\n  world & co\n\nend');
      // A break at the very end of a block is not a line that readers see.
      assert.equal(await strip('<p>line<br></p><p>next</p><pre>a\n</pre>b'), 'line\n\nnext\n\na\nb');
      // The browser's own innerText of the same page is the reference.
      const samples = [
        '<h1>Title</h1><p>One</p><p>Two <b>bold</b>, <i>it</i>alic</p><div>x<div>y</div>z</div>',
        '<div>  spaced \n out <span> text </span></div><ul>\n <li>a</li>\n <li>b<ul><li>c</li></ul></li></ul>',
        '<p>line<br>two</p><p>next</p><pre>a\n  b</pre><p>end</p>',
        '<section><h2>H</h2>loose<p>para</p>tail</section><blockquote>q</blockquote>',
        '<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2 <b>x</b></td></tr></table>',
      ];
      const plain = await session.context.newPage();
      for (const sample of samples) {
        await plain.setContent(sample);
        assert.equal(await strip(sample), (await plain.evaluate(() => document.body.innerText)).trim());
      }
    },
  },
  {
    tool: 'strip-html-tags',
    name: 'LK-239 the time grows with the length of the text, not faster',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('strip-html-tags');
      const sample = '<p>hello there</p>\n<pre>a\n</pre>x<br>\n';
      const output = () => document.querySelector('#result .text-output')?.textContent;
      const measure = async (count) => {
        await page.evaluate(([sample, count]) => {
          document.querySelector('#result').textContent = '';
          document.querySelector('[name="input"]').value = sample.repeat(count);
        }, [sample, count]);
        return processorTime(page, async () => {
          await page.evaluate(() => document.querySelector('#tool-form').requestSubmit());
          await page.waitForFunction(output);
        });
      };
      const best = async (count) => Math.min(await measure(count), await measure(count), await measure(count));
      await measure(3);
      assert.equal(await page.evaluate(output), Array(3).fill('hello there\n\na\nx').join('\n\n'));
      const short = await best(4000), long = await best(32000);
      assert.ok(long < Math.max(short, 40) * 20, `${Math.round(short)} ms for 4000 parts, ${Math.round(long)} ms for 32000`);
    },
  },
  {
    tool: 'html-to-markdown',
    name: 'LK-241 writes tables that a Markdown reader understands and leaves out code',
    async run({ open }) {
      const { marked } = await import('marked');
      const session = await open();
      const table = '<table><thead><tr><th>City</th><th align="right">Pop|n</th></tr></thead><tbody><tr><td>Oslo<br>N</td><td>7 <b>m</b></td></tr><tr><td colspan="2">all</td></tr></tbody></table>';
      const { text: markdown } = await session.runTool('html-to-markdown', { input: `<h2>T</h2>${table}<style>i{}</style><script>go()</script>` });
      assert.doesNotMatch(markdown, /i\{\}|go\(\)/);
      const found = marked.lexer(markdown).find((token) => token.type === 'table');
      assert.deepEqual(found.header.map((cell) => cell.text), ['City', 'Pop|n']);
      assert.deepEqual(found.rows.map((row) => row.map((cell) => cell.text)), [['Oslo<br>N', '7 **m**'], ['all', '']]);
      assert.equal(found.align[1], 'right');
      const article = await session.runTool('html-article-extractor', { input: `<article><p>Some words here.</p>${table}</article>` });
      assert.match(article.text, /\| City .*\n\| -+ \| -+: \|\n\| Oslo/);
      const plain = await session.runTool('html-to-markdown', { input: '<table><tr><td>a</td><td>b</td></tr></table>' });
      assert.match(plain.text, /^\|\s+\|\s+\|\n\| --- \| --- \|\n\| a +\| b +\|$/);
      const bars = await session.runTool('html-to-markdown', { input: '<table><tr><th>re</th><th>x</th></tr><tr><td><code>a\\|b &lt;i&gt; *</code></td><td>c\\|d</td></tr></table>' });
      const reader = await session.context.newPage();
      await reader.setContent(await marked.parse(bars.text));
      assert.deepEqual(await reader.locator('td').allInnerTexts(), ['a\\|b <i> *', 'c\\|d']);
      assert.equal(await reader.locator('td code').count(), 1);
      const layout = await session.runTool('html-to-markdown', { input: '<table><tr><td><h2>Side</h2></td><td><table><tr><th>x</th></tr><tr><td>1</td></tr></table></td></tr></table>' });
      assert.match(layout.text, /^## Side\n\n\| x   \|\n\| --- \|\n\| 1   \|$/);
    },
  },
  {
    tool: 'html-to-markdown',
    name: 'LK-241 text that looks like a tag or an entity is read back unchanged',
    async run({ open }) {
      const { marked } = await import('marked');
      const session = await open();
      const reader = await session.context.newPage();
      const readBack = async (tool, input) => {
        const { text: markdown } = await session.runTool(tool, { input });
        await reader.setContent(await marked.parse(markdown));
        return { markdown, page: (await reader.locator('body').innerText()).trim() };
      };
      const plain = await readBack('html-to-markdown', '<p>Use the &lt;br&gt; tag, a &lt; b, &amp;amp; and &lt;b&gt;x&lt;/b&gt;, AT&amp;T, &lt;<i>b</i>&gt;</p>');
      assert.equal(plain.markdown, 'Use the \\<br> tag, a < b, \\&amp; and \\<b>x\\</b>, AT&T, \\<_b_\\>');
      assert.equal(plain.page, 'Use the <br> tag, a < b, &amp; and <b>x</b>, AT&T, <b>');
      assert.equal((await readBack('html-to-markdown', '<p>Open http://host:8318/&lt;id&gt; now</p><p>&lt;div&gt;</p>')).page, 'Open http://host:8318/<id> now\n\n<div>');
      await readBack('html-to-markdown', '<table><tr><th>&amp;copy;</th><th>x</th></tr><tr><td>&lt;i&gt;text</td><td><code>&lt;b&gt; &amp;amp;</code></td></tr></table>');
      assert.deepEqual(await reader.locator('th, td').allInnerTexts(), ['&copy;', 'x', '<i>text', '<b> &amp;']);
      await readBack('html-to-markdown', '<p><img src="a.png" alt="the &lt;br&gt; &amp;amp; tag" title="&amp;lt;"> <a href="https://e.org/?a&amp;amp;copy;=1&amp;b=2" title="&amp;amp;">z</a></p>');
      assert.deepEqual(await reader.locator('img').evaluate((node) => [node.alt, node.title]), ['the <br> &amp; tag', '&lt;']);
      assert.deepEqual(await reader.locator('a').evaluate((node) => [node.getAttribute('href'), node.title]), ['https://e.org/?a&amp;copy;=1&b=2', '&amp;']);
      const code = await session.runTool('html-to-markdown', { input: '<p><code>&lt;br&gt;</code></p><pre><code>a &lt;b&gt; &amp;amp;</code></pre>' });
      assert.equal(code.text, '`<br>`\n\n```\na <b> &amp;\n```');
      const article = await session.runTool('html-article-extractor', { input: '<article><p>Use the &lt;br&gt; tag</p></article>' });
      assert.equal(article.text, 'Use the \\<br> tag\n');
      assert.equal(article.stats['Article words'], '4');
      // The text export of a book is not Markdown.
      const epub = await book();
      const exported = await session.runTool('epub-reader', { files: epub, mode: 'Export text' });
      assert.match(exported.text, /5 \* 3 = 15 & <br> &amp; snake_case_name/);
    },
  },
  {
    tool: 'markdown-table-generator',
    name: 'LK-247 reads quoted cells',
    async run({ open }) {
      const { marked } = await import('marked');
      const session = await open();
      const result = await session.runTool('markdown-table-generator', { input: 'Name,City,Note\n"Smith, John",London,"says ""hi"""\n"a|b\nc",x,' });
      assert.equal(result.stats.Columns, '3');
      const [table] = marked.lexer(result.text);
      assert.deepEqual(table.rows.map((row) => row.map((cell) => cell.text)), [['Smith, John', 'London', 'says "hi"'], ['a|b<br>c', 'x', '']]);
      const bars = await session.runTool('markdown-table-generator', { input: 're,x\na\\|b,2' });
      assert.deepEqual(marked.lexer(bars.text)[0].rows[0].map((cell) => marked.parseInline(cell.text)), ['a\\|b', '2']);
      const open_ = await session.runTool('markdown-table-generator', { input: 'a,b\n"c,d\ne,f' });
      assert.match(open_.error, /Row 2 has an opening quote/);
    },
  },
  {
    tool: 'markdown-table-generator',
    name: 'LK-666 keeps the first row in the body when it is not a header',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('markdown-table-generator', { input: 'a,b\n1,2', header: false });
      assert.equal(result.text, '|     |     |\n| --- | --- |\n| a   | b   |\n| 1   | 2   |\n');
      assert.equal(result.stats.Rows, '2');
    },
  },
  {
    tool: 'markdown-slides',
    name: 'LK-248 converts the Markdown and takes the title from it',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('markdown-slides', {
        input: '# My <Deck> & more\n\n- one & two\n\n**bold** ![p](p.png)\n\n---\n\n## Second\n\n[back](#my--more)\n\n```\n---\n# code\n```\n\n# Third',
      });
      assert.equal(result.stats.Slides, '3');
      const page = await session.context.newPage();
      await page.setContent(text(result, 'slides.html'));
      assert.equal(await page.title(), 'My & more');
      assert.equal(await page.locator('.slide.active h1').innerText(), 'My & more');
      assert.equal(await page.locator('.slide.active li').innerText(), 'one & two');
      assert.equal(await page.locator('.slide.active strong').count(), 1);
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.locator('.slide.active h2').innerText(), 'Second');
      assert.equal(await (await page.locator('.slide.active pre').innerText()).trim(), '---\n# code');
      assert.equal(await page.locator('nav span').innerText(), '2 / 3');
      const loose = await session.runTool('markdown-slides', { input: '---\ntitle: My talk: part 2\n---\n\n# One\n\n# Two' });
      assert.deepEqual([loose.error, loose.stats.Slides], [undefined, '2']);
      assert.match(text(loose, 'slides.html'), /<title>One<\/title>/);
    },
  },
  {
    tool: 'markdown-slides',
    name: 'LK-248 addresses in lines of their own count for every slide and make no slide',
    async run({ open }) {
      const session = await open();
      const page = await session.context.newPage();
      const deck = async (input) => {
        const result = await session.runTool('markdown-slides', { input });
        await page.setContent(text(result, 'slides.html'));
        return { slides: await page.locator('.slide .inner').evaluateAll((nodes) => nodes.map((node) => node.innerHTML.trim())), stats: result.stats.Slides };
      };
      const { slides, stats } = await deck('[site][x]\n\n---\n\n## B\n\n![p][pic] [own][o]\n\n[o]: https://e.org/own\n\n---\n\n<!-- note to myself -->\n\n---\n\n## B\n\n`[x]: no`\n\n---\n\n[x]: https://e.org/r\n[x]: https://e.org/second\n[pic]: p.png "Title"');
      assert.deepEqual(slides, ['<p><a href="https://e.org/r">site</a></p>', '<h2 id="b">B</h2>\n<p><img src="p.png" alt="p" title="Title"> <a href="https://e.org/own">own</a></p>', '<h2 id="b-1">B</h2>\n<p><code>[x]: no</code></p>']);
      assert.equal(stats, '3');
      assert.match((await session.runTool('markdown-slides', { input: '[x]: https://e.org/r' })).error, /Enter some Markdown/);
    },
  },
  {
    tool: 'markdown-to-docx',
    name: 'LK-249 keeps asterisks, underscores, code, pictures and links',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('markdown-to-docx', {
        input: '2 * 3 * 4 = 24\n\nmy__var__name\n\nUse `a*b*c` and `__init__` **here**\n\n![logo](l.png)\n\n[M](https://e.org/M_(p)) end',
      });
      const xml = await unzip(result.files[0].bytes, 'word/document.xml');
      const lines = [...xml.matchAll(/<w:p[ >].*?<\/w:p>/g)].map(([part]) => [...part.matchAll(/<w:t [^>]*>([^<]*)/g)].map((match) => match[1]).join(''));
      assert.deepEqual(lines, ['2 * 3 * 4 = 24', 'my__var__name', 'Use a*b*c and __init__ here', 'logo (l.png)', 'M end']);
      assert.match(xml, /<w:b\/>[^]*?here/);
      assert.match(await unzip(result.files[0].bytes, 'word/_rels/document.xml.rels'), /Target="https:\/\/e\.org\/M_\(p\)"/);
    },
  },
  {
    tool: 'markdown-to-docx',
    name: 'LK-249 keeps HTML links, HTML pictures and lists that start at 0',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('markdown-to-docx', { input: '0. zero\n1. one\n\n<a href="https://e.org/x">site</a> &eacute; <img src=logo.png>' });
      const xml = await unzip(result.files[0].bytes, 'word/document.xml');
      const lines = [...xml.matchAll(/<w:p[ >].*?<\/w:p>/g)].map(([part]) => [...part.matchAll(/<w:t [^>]*>([^<]*)/g)].map((match) => match[1]).join(''));
      assert.deepEqual(lines, ['0.zero', '1.one', 'site é logo.png']);
      assert.match(xml, /<w:hyperlink r:id="link1">.*?>site<.*?<\/w:hyperlink>/);
      assert.match(await unzip(result.files[0].bytes, 'word/_rels/document.xml.rels'), /Id="link1"[^>]*Target="https:\/\/e\.org\/x"/);
    },
  },
  {
    tool: 'markdown-to-docx',
    name: 'LK-673 leaves out characters that Word documents cannot hold',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('markdown-to-docx', { input: 'Page one\fPage two\u0002\u001b\n\n```\na\fb\n```' });
      const xml = await unzip(result.files[0].bytes, 'word/document.xml');
      assert.doesNotMatch(xml, /[\0-\x08\x0b\x0c\x0e-\x1f]/);
      const errors = await session.page.evaluate((source) => new DOMParser().parseFromString(source, 'application/xml').querySelectorAll('parsererror').length, xml);
      assert.equal(errors, 0);
    },
  },
  {
    tool: 'text-suite',
    name: 'LK-412 contents links scroll inside the preview and work in the saved file',
    async run({ open }) {
      const session = await open();
      const page = await preview(session, `- [Install](#install)\n- [Über](#über-uns)\n- [Links](#links)\n- [site](https://example.test/)\n\n${'para\n\n'.repeat(150)}## Install\n\n## Über uns\n\n## Links`);
      const target = page.locator('[data-preview-view] h2', { hasText: 'Install' });
      assert.equal(await visible(target), false);
      await page.locator('[data-preview-view] a', { hasText: 'Install' }).click();
      assert.match(page.url(), /#\/tool\/text-suite/);
      assert.equal(await visible(target), true);
      await page.evaluate(() => scrollTo(0, 0));
      await page.locator('[data-preview-view] a', { hasText: 'Über' }).click({ button: 'middle' });
      assert.equal(await visible(page.locator('[data-preview-view] h2', { hasText: 'Über' })), true);
      // A right-click opens the context menu and nothing else.
      await page.evaluate(() => { scrollTo(0, 0); document.activeElement.blur(); });
      await page.locator('[data-preview-view] a', { hasText: 'Links' }).click({ button: 'right' });
      await page.waitForTimeout(100);
      // In Safari no link gets the focus from the mouse.
      assert.match(await page.evaluate(() => `${scrollY} ${document.activeElement.tagName}`), /^0 (?:A|MAIN)$/);
      const web = page.locator('[data-preview-view] a', { hasText: 'site' });
      assert.equal(await web.getAttribute('target'), '_blank');
      assert.match(await web.getAttribute('rel'), /noopener/);
      await page.locator('[data-menu="File"]').click();
      await page.locator('[data-menu-action="save:html"]').click();
      const saved = await page.locator('[data-save-result] a').evaluate(async (node) => (await fetch(node.href)).text());
      const file = await session.context.newPage();
      await file.setContent(saved);
      for (const name of ['Install', 'Über', 'Links']) assert.equal(await file.locator('a', { hasText: name }).evaluate((node) => document.getElementById(decodeURIComponent(node.hash.slice(1)))?.tagName), 'H2');
    },
  },
  {
    tool: 'epub-reader',
    name: 'LK-477 footnotes and chapter links stay in the book',
    async run({ open }) {
      const session = await open();
      await session.runTool('epub-reader', { files: await book() });
      const { page } = session, shown = page.locator('.prose-preview');
      const url = page.url();
      for (const [name, target] of [['1', 'Note text'], ['Two', 'Deep'], ['Start of two', 'Chapter 2']]) {
        await shown.getByRole('link', { name, exact: true }).click();
        assert.equal(page.url(), url);
        assert.equal(await visible(shown.getByText(target, { exact: true })), true, target);
      }
      await shown.getByText('Gone').click();
      assert.equal(page.url(), url);
    },
  },
  {
    tool: 'epub-reader',
    name: 'LK-627 LK-628 LK-629 chapters with an empty title, pictures and plain text export',
    async run({ open }) {
      const session = await open();
      await session.runTool('epub-reader', { files: await book('<title/><script src="x.js"/>') });
      const shown = session.page.locator('.prose-preview');
      assert.match(await shown.innerText(), /Alpha/);
      await session.page.waitForFunction(() => [...document.querySelectorAll('.prose-preview img')].every((node) => node.complete));
      const images = await shown.locator('img').evaluateAll((nodes) => nodes.map((node) => [node.src.slice(0, 15), node.naturalWidth > 0]));
      assert.deepEqual(images, [['data:image/png;', true], ['data:image/svg+', true]]);
      assert.deepEqual(session.log.filter((line) => /404|requestfailed/.test(line)), []);
      const result = await session.runTool('epub-reader', { files: await book(), mode: 'Export text' });
      assert.match(result.text, /5 \* 3 = 15 & <br> &amp; snake_case_name \[1\]\./);
      assert.match(result.text, /Alpha1 Two[\s\S]*pic/);
      assert.doesNotMatch(result.text, /!\[|\]\(/);
    },
  },
  {
    tool: 'link-in-bio-generator',
    name: 'LK-481 the generated page is shown apart from the app',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('link-in-bio-generator');
      const measure = () => page.evaluate(() => ['body', '#main', '#main h1', '.sidebar a'].map((name) => { const css = getComputedStyle(document.querySelector(name)); return [css.display, css.padding, css.width, css.textAlign, css.color, css.fontFamily].join('|'); }));
      const before = await measure();
      await page.locator('#run').click();
      await page.waitForSelector('#result .download-link');
      assert.deepEqual(await measure(), before);
      const frame = page.frameLocator('#result iframe');
      assert.equal(await frame.locator('h1').innerText(), 'Ada Lovelace');
      await frame.locator('a').first().click();
      await page.waitForTimeout(200);
      assert.equal(await frame.locator('h1').innerText(), 'Ada Lovelace');
    },
  },
  {
    tool: 'text-suite',
    name: 'LK-481 styles inside a document leave the app alone',
    async run({ open }) {
      const session = await open();
      const hostile = 'Text\n\n<style>button{display:none!important} .sidebar{display:none}</style>\n\n<div id="main" class="sidebar" style="position:fixed;inset:0;z-index:99999;text-align:center;color:red">cover</div>\n\n<img src=x style="position:fixed">';
      const page = await preview(session, hostile);
      assert.equal(await page.locator('[data-mode-edit]').isVisible(), true);
      assert.equal(await page.locator('.sidebar').first().isVisible(), true);
      const cover = page.locator('[data-preview-view]').getByText('cover');
      assert.deepEqual(await cover.evaluate((node) => { const css = getComputedStyle(node); return [css.position, css.textAlign, node.id, node.className]; }), ['static', 'center', 'doc-main', '']);
      await session.runTool('epub-reader', { files: await book() });
      assert.equal(await page.locator('#run').evaluate((node) => getComputedStyle(node).visibility), 'visible');
    },
  },
  {
    tool: 'markdown-editor',
    name: 'LK-483 an opened file fills the text box, and typing changes the result',
    async run({ open }) {
      const session = await open();
      for (const tool of ['markdown-editor', 'markdown-preview', 'markdown-to-html']) {
        const page = await session.openTool(tool);
        const box = page.locator('#tool-form [name="input"]'), sample = await box.inputValue();
        await page.locator('#tool-form [name="files"]').setInputFiles(upload('up.md', '# From file\n\nBody'));
        await page.waitForFunction(() => document.querySelector('[name="input"]').value.startsWith('# From file'));
        await page.locator('.prose-preview', { hasText: 'From file' }).waitFor();
        await box.fill('# Typed afterwards');
        await page.locator('.prose-preview', { hasText: 'Typed afterwards' }).waitFor();
        assert.equal(await page.locator('.download-link').getAttribute('download'), 'up.html');
        await page.getByRole('button', { name: 'Remove up.md' }).click();
        assert.equal(await box.inputValue(), '# Typed afterwards');
        await page.locator('[download="document.html"]').waitFor();
        await page.locator('#tool-form [name="files"]').setInputFiles(upload('up.md', '# From file\n\nBody'));
        await page.waitForFunction(() => document.querySelector('[name="input"]').value.startsWith('# From file'));
        assert.ok(sample.includes('Markdown'));
      }
    },
  },
  {
    tool: 'markdown-preview',
    name: 'LK-483 a sample replaces an opened file, a preset leaves it open',
    async run({ open }) {
      const session = await open();
      const file = upload('up.md', '# From file');
      let page = await session.openTool('markdown-preview');
      await page.evaluate(() => localStorage.setItem('localkit:presets', JSON.stringify({ 'markdown-preview': { mine: { input: '# Preset text' } }, 'csv-to-json': { mine: { input: '', delimiter: 'Semicolon' } } })));
      await page.reload();
      const open_ = async (contents = file) => { await page.locator('#tool-form [name="files"]').setInputFiles(contents); await page.locator('[data-remove-file]').waitFor(); };
      const shown = page.locator('.prose-preview'), box = page.locator('#tool-form [name="input"]');
      await open_();
      await shown.getByText('From file').waitFor();
      await box.fill('# Typed');
      await shown.getByText('Typed').waitFor();
      await page.locator('[data-action="sample-tool"]').click();
      await page.waitForFunction(() => { const head = document.querySelector('[name="input"]').value.match(/# (.*)/)[1]; return head !== 'Typed' && document.querySelector('.prose-preview').textContent.includes(head); });
      assert.equal(await page.locator('[data-remove-file]').count(), 0);
      await open_(); // The same file again.
      await shown.getByText('From file').waitFor();
      await page.locator('#preset-select').selectOption('mine');
      await page.getByText('up.md stays open, so its text is used.').waitFor();
      await page.waitForTimeout(300);
      assert.equal(await box.inputValue(), '# From file');
      assert.match(await shown.innerText(), /From file/);
      // Without the file the preset's text is used.
      await page.getByRole('button', { name: 'Remove up.md' }).click();
      await shown.getByText('Preset text').waitFor();
      assert.equal(await box.inputValue(), '# Preset text');
      await box.fill('# Typed');
      await page.locator('#preset-select').selectOption('');
      await page.locator('#preset-select').selectOption('mine');
      await shown.getByText('Preset text').waitFor();
      // Changes to an opened file stay as well.
      page = await session.openTool('csv-to-json');
      await open_(upload('f.csv', 'a;b\n3;4'));
      await page.waitForFunction(() => document.querySelector('[name="input"]').value === 'a;b\n3;4');
      await box.fill('a;b\n3;5');
      await page.locator('#preset-select').selectOption('mine');
      assert.equal(await page.locator('[name="delimiter"]').inputValue(), 'Semicolon');
      assert.equal(await box.inputValue(), 'a;b\n3;5');
      await page.locator('#run').click();
      await page.locator('#result .text-output').waitFor();
      assert.deepEqual(JSON.parse(await page.locator('#result .text-output').innerText()), [{ a: '3', b: '5' }]);
    },
  },
  {
    tool: 'markdown-to-pdf',
    name: 'LK-483 a preset saved while a file is open holds the options and not the text',
    async run({ open }) {
      const session = await open();
      session.page.removeAllListeners('dialog');
      session.page.on('dialog', (dialog) => dialog.accept('letterhead'));
      const page = await session.openTool('markdown-to-pdf');
      const box = page.locator('#tool-form [name="input"]'), footer = page.locator('[name="footerText"]'), files = page.locator('#tool-form [name="files"]');
      const stored = (key) => page.evaluate((name) => JSON.parse(localStorage.getItem('localkit:' + name)), key);
      // Drafts are saved a moment after the last change.
      const draft = () => page.waitForTimeout(500).then(() => stored('draft:markdown-to-pdf'));
      const waitForText = (start) => page.waitForFunction((value) => document.querySelector('[name="input"]').value.startsWith(value), start);
      await box.fill('Written before');
      await files.setInputFiles(upload('report.md', '# Quarterly report ' + 'word '.repeat(3000)));
      await waitForText('# Quarterly');
      await footer.fill('ACME Ltd');
      // The draft keeps what the user wrote, as before the file was opened.
      assert.equal((await draft()).input, 'Written before');
      assert.equal((await draft()).footerText, 'ACME Ltd');
      await page.locator('[data-action="save-preset"]').click();
      await page.getByText('Preset saved without the text of report.md.').waitFor();
      const preset = (await stored('presets'))['markdown-to-pdf'].letterhead;
      assert.equal(preset.footerText, 'ACME Ltd');
      assert.ok(!('input' in preset));
      // Saving and deleting leave the file open.
      assert.equal(await page.locator('[data-remove-file]').count(), 1);
      assert.match(await box.inputValue(), /^# Quarterly/);
      await footer.fill('');
      await page.locator('#preset-select').selectOption('letterhead');
      assert.equal(await footer.inputValue(), 'ACME Ltd');
      assert.match(await box.inputValue(), /^# Quarterly/);
      await page.locator('[data-action="delete-preset"]').click();
      assert.deepEqual(await page.locator('#preset-select option').allInnerTexts(), ['Choose a preset…']);
      assert.equal(await page.locator('[data-action="delete-preset"]').isDisabled(), true);
      assert.equal(await page.locator('[data-remove-file]').count(), 1);
      // A link carries the text if it fits, and the options in any case.
      const copied = async () => {
        await page.evaluate(() => { window.copied = ''; navigator.clipboard.writeText = async (text) => { window.copied = text; }; });
        await page.locator('[data-action="copy-link"]').click();
        await page.waitForFunction(() => window.copied);
        return JSON.parse(Buffer.from((await page.evaluate(() => window.copied)).split('?d=')[1], 'base64url').toString());
      };
      const long = await copied();
      assert.deepEqual([long.footerText, 'input' in long], ['ACME Ltd', false]);
      await page.getByText('Link copied without the text of report.md.').waitFor();
      await files.setInputFiles(upload('short.md', '# Short'));
      await waitForText('# Short');
      assert.equal((await copied()).input, '# Short');
      // Text typed into an opened file is the user's own and becomes the draft.
      await box.fill('# Short and edited');
      assert.equal((await draft()).input, '# Short and edited');
      // Without a file, a preset holds the text as before.
      await page.getByRole('button', { name: 'Remove short.md' }).click();
      await page.locator('[data-action="save-preset"]').click();
      await page.getByText('Preset saved.', { exact: true }).waitFor();
      assert.equal((await stored('presets'))['markdown-to-pdf'].letterhead.input, '# Short and edited');
    },
  },
  {
    tool: 'html-article-extractor',
    name: 'LK-483 HTML tools use the text typed after opening a file',
    async run({ open }) {
      const session = await open();
      const cases = [
        ['html-article-extractor', '<article><p>From file</p></article>', '<article><p>Typed</p></article>', /Typed/],
        ['html-table-extractor', '<table><tr><td>From</td></tr></table>', '<table><tr><td>T</td></tr><tr><td>U</td></tr></table>', /1\t2\t1/],
        ['alt-text-checker', '<img src="file.png">', '<img src="typed.png">', /typed\.png/],
        ['csv-formatter', 'a,b\n1,2', 'typed,b\n1,2', /typed/],
      ];
      for (const [tool, first, second, expected] of cases) {
        const page = await session.openTool(tool);
        await page.locator('#tool-form [name="files"]').setInputFiles(upload(tool === 'csv-formatter' ? 'f.csv' : 'f.html', first));
        await page.waitForFunction((value) => document.querySelector('[name="input"]').value === value, first);
        await page.locator('#tool-form [name="input"]').fill(second);
        await page.locator('#run').click();
        await page.waitForSelector('#result .stats, #result .text-output, #result table');
        assert.match(await page.locator('#result').innerText(), expected, tool);
      }
      // A file in another encoding or a long one stays out of the box but is still used until the user types.
      const page = await session.openTool('html-article-extractor');
      const sample = await page.locator('[name="input"]').inputValue();
      await page.locator('[name="files"]').setInputFiles(upload('long.html', `<article><p>${'word '.repeat(150000)}</p></article>`));
      await page.waitForFunction(() => /Using long\.html/.test(document.querySelector('[name="input"]').placeholder));
      await page.locator('#run').click();
      await page.locator('#result .stats', { hasText: /150000/ }).waitFor();
      await page.getByRole('button', { name: 'Remove long.html' }).click();
      assert.equal(await page.locator('[name="input"]').inputValue(), sample);
      await page.locator('[name="files"]').setInputFiles(upload('long.html', `<article><p>${'word '.repeat(150000)}</p></article>`));
      await page.waitForFunction(() => /Using long\.html/.test(document.querySelector('[name="input"]').placeholder));
      await page.locator('[name="input"]').fill('<article><p>Typed</p></article>');
      await page.locator('#run').click();
      await page.locator('#result .stats', { hasText: /words1$/ }).waitFor();
    },
  },
  {
    tool: 'markdown-toc',
    name: 'LK-657 links match the anchors GitHub gives to headings',
    async run({ open }) {
      const session = await open();
      const input = "# What's New\n\n## Über uns\n\n## my_func `a b` & more\n\n## A\n\n## A\n\n## A-1\n\n```sh\n# install deps\n```\n\n## [1.0] - [x](y)\n\n## Привет, мир!";
      const { text: toc } = await session.runTool('markdown-toc', { input });
      assert.deepEqual([...toc.matchAll(/\]\(#([^)]*)\)$/gm)].map((match) => match[1]), ['whats-new', 'über-uns', 'my_func-a-b--more', 'a', 'a-1', 'a-1-1', '10---x', 'привет-мир']);
      assert.doesNotMatch(toc, /install/);
      for (const block of ['title: My post\ntags: [a, b]', 'title: My post: part 2', '# Site settings\ntitle: My post: part 2']) {
        assert.equal((await session.runTool('markdown-toc', { input: `---\n${block}\n---\n\n# Intro\n\n## Setup` })).text, '- [Intro](#intro)\n  - [Setup](#setup)');
      }
      assert.equal((await session.runTool('markdown-toc', { input: '---\n\nWords\n\n---\n\n# Intro' })).text, '- [Intro](#intro)');
      // Every link leads to a heading in LocalKit's own preview, too.
      const page = await openLink(session, 'markdown-preview', toc + '\n\n' + input);
      const missing = await page.locator('.prose-preview a[href^="#"]').evaluateAll((nodes) => nodes.filter((node) => !document.getElementById('doc-' + decodeURIComponent(node.hash.slice(1)))).map((node) => node.hash));
      assert.deepEqual(missing, []);
      assert.equal(await page.locator('.prose-preview a[href^="#"]').count(), 8);
    },
  },
  {
    tool: 'markdown-frontmatter',
    name: 'LK-667 keeps text between horizontal rules',
    async run({ open }) {
      const session = await open();
      const run = async (input, mode = 'Remove frontmatter') => (await session.runTool('markdown-frontmatter', { input, mode, ...(mode.startsWith('Set') ? { title: 'T' } : {}) })).text;
      const rules = '---\n\nSection one\n\n---\n\nSection two';
      assert.equal(await run(rules), rules);
      assert.equal(await run('---\n# Heading\n---\nText'), '---\n# Heading\n---\nText');
      assert.match(await run(rules, 'Set frontmatter'), /^---\ntitle: T\ndate: [\d-]+\n---\n---\n\nSection one/);
      assert.equal(await run('---\n---\nBody\n---\nmore'), 'Body\n---\nmore');
      assert.equal(await run('---\ntitle: a\ntext: a --- b\n---\nBody'), 'Body');
      const commented = '---\n# Site settings\ntitle: My post: part 2\n---\nBody';
      assert.equal(await run(commented), 'Body');
      assert.match(await run(commented, 'Set frontmatter'), /^---\n# Site settings\ntitle: T\ndate: [\d-]+\n---\nBody$/);
    },
  },
  {
    tool: 'html-article-extractor',
    name: 'LK-668 keeps the headline and reads pages wrapped in a form',
    async run({ open }) {
      const session = await open();
      const run = (input) => session.runTool('html-article-extractor', { input });
      const story = '<article><header><h1>The Headline</h1><p>By Ann</p></header><p>Body of the story.</p></article>';
      const expected = '# The Headline\n\nBy Ann\n\nBody of the story.\n';
      assert.equal((await run(`<header><h2>Site</h2></header><main>${story}</main><footer>f</footer>`)).text, expected);
      assert.equal((await run(`<form id="aspnetForm"><header>Site</header><input value="x">${story}</form>`)).text, expected);
      assert.equal((await run(`${story}<form><p>Sign up</p><input></form>`)).text, expected);
      // Without article and main, the header next to the text is the headline and the one of the page is not.
      const post = '<div class="post"><header><h1>Post headline</h1><p>By Ann</p></header><div><p>Text of the post.</p><h2>More</h2></div></div>';
      const wanted = '# Post headline\n\nBy Ann\n\nText of the post.\n\n## More\n';
      for (const page of [post, `<div id="page"><header><h1>Site</h1><p>Tagline</p></header>${post}</div>`, `<header>Site</header><section>${post}</section>`]) assert.equal((await run(page)).text, wanted);
      for (const banner of ['<header><h1>Site</h1></header><h1>Own</h1>', '<header><p>Site</p></header><h1>Own</h1>', '<header><h2>Site</h2></header><div><h1>Own</h1></div>']) {
        assert.equal((await run(`<div>${banner}<p>Text of the post.</p></div>`)).text, '# Own\n\nText of the post.\n');
      }
      assert.equal((await run('<div><header><h1>Site</h1></header><main><h2>Own</h2><p>Text.</p></main></div>')).text, '## Own\n\nText.\n');
      const empty = await run('<nav>Menu</nav>');
      assert.match(empty.error, /No article content/);
      assert.deepEqual(empty.files, []);
    },
  },
  {
    tool: 'html-table-extractor',
    name: 'LK-669 keeps values under their columns when cells are merged',
    async run({ open }) {
      const session = await open();
      const run = (input) => session.runTool('html-table-extractor', { input });
      const result = await run('<table><tr><th colspan="2">Head</th><th>C</th></tr><tr><td rowspan="2">x</td><td>1</td><td>2</td></tr><tr><td>3<br>b</td><td>4</td></tr></table>');
      assert.equal(result.files[0].bytes.toString(), 'Head,,C\nx,1,2\n,3 b,4\n');
      assert.deepEqual(result.table, [['1', '3', '3']]);
      const group = await run('<table><thead><tr><th rowspan="5">h</th><th>i</th></tr></thead><tbody><tr><td rowspan="0">a</td><td>1</td></tr><tr><td>2</td></tr><tr><td colspan="100%">total</td></tr></tbody></table>');
      assert.equal(group.files[0].bytes.toString(), 'h,i\na,1\n,2\n,total\n');
    },
  },
  {
    tool: 'markdown-frontmatter',
    name: "LK-934 writes the date of the user's own time zone",
    async run({ open }) {
      for (const [timezoneId, instant, date] of [['America/New_York', '2026-12-24T02:30:00Z', '2026-12-23'], ['Pacific/Auckland', '2026-12-23T13:00:00Z', '2026-12-24']]) {
        const session = await open({ context: { timezoneId } });
        await session.page.clock.setFixedTime(new Date(instant));
        const { text: output } = await session.runTool('markdown-frontmatter', { title: 'T' });
        assert.ok(output.includes(`date: ${date}\n`), output);
      }
    },
  },
  {
    tool: 'markdown-preview',
    name: 'shown documents work over plain HTTP, and result tables in them can be sorted',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const page = await openLink(session, 'markdown-preview', '[In](#in)\n\n| n |\n| --- |\n| 2 |\n| 1 |\n\n<details><summary>More</summary>\n\n## In\n\n</details>');
      await page.locator(view).locator('th').first().click();
      assert.deepEqual(await page.locator('.prose-preview td').allInnerTexts(), ['1', '2']);
      await page.locator('.prose-preview a', { hasText: 'In' }).click();
      assert.equal(await page.locator('.prose-preview h2').isVisible(), true);
      assert.match(page.url(), /markdown-preview/);
    },
  },
];
