// Texts that keep a library busy for minutes, and very long texts: the page goes on answering, Stop ends the work, and results are the same.
import assert from 'node:assert/strict';

const put = (field, text) => field.evaluate((box, value) => {
  box.value = value;
  box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
}, text);
const field = (page, name) => page.locator(`#tool-form [name="${name}"]`);
const start = page => page.locator('#tool-form #run').evaluate(button => button.click());
const ended = page => page.waitForFunction(() => !document.querySelector('#tool-form').hasAttribute('aria-busy') && !document.querySelector('#result .result-empty') && document.querySelector('#result').firstElementChild);
const stopWhenShown = async button => { await button.waitFor(); await button.click(); };
const settled = page => page.locator('#tool-form:not([aria-busy])').waitFor();
const box = page => page.locator('#result .text-output');
const lines = count => Array.from({ length: count }, (_, i) => `- name: item ${i}\n  size: ${i}`).join('\n');

export const checks = [
  {
    tool: 'markdown-formatter',
    name: 'texts that take minutes leave the page free, and Stop ends the work',
    async run({ open }) {
      const session = await open();
      for (const [id, name, text] of [['markdown-formatter', 'input', '['.repeat(100000)], ['html-formatter', 'input', '<p>'.repeat(300000)], ['markdown-preview', 'input', '/*a'.repeat(100000)]]) {
        const page = await session.openTool(id);
        await put(field(page, name), text);
        await start(page);
        await stopWhenShown(page.locator('#stop-run'));
        await settled(page);
        assert.match(await page.locator('#result').textContent(), /Stopped\./, id);
        await put(field(page, name), id === 'html-formatter' ? '<p>short</p>' : 'short');
        await start(page);
        await page.locator('#result', { hasText: 'short' }).waitFor();
      }
    },
  },
  {
    tool: 'markdown-preview',
    name: 'typing replaces the reading of a text that takes long, and Stop shows for it as well',
    async run({ open }) {
      const page = await (await open()).openTool('markdown-preview');
      await put(field(page, 'input'), '/*a'.repeat(100000));
      await page.locator('#stop-run').waitFor();
      await put(field(page, 'input'), '# Next');
      await page.locator('#result h1', { hasText: 'Next' }).waitFor();
      assert.equal(await page.locator('#stop-run').isVisible(), false);
    },
  },
  {
    tool: 'yaml-json',
    name: 'long texts and files give the result of short ones, with their encoding',
    async run({ open }) {
      const session = await open(), { page } = session, long = lines(400);
      const { text } = await session.runTool('yaml-json', { input: long });
      const rows = JSON.parse(text ?? await box(page).textContent());
      assert.deepEqual([rows.length, rows[399]], [400, { name: 'item 399', size: 399 }]);
      // The order of keys that look like numbers, which no message to a worker keeps by itself
      await session.runTool('yaml-studio', { input: `b: 1\n200: x\n10: y\nc:\n${lines(200).replace(/^/gm, '  ')}` });
      assert.match((await page.locator('#result').textContent()).replace(/\s+/g, ' '), /b.*200.*10.*c/);
      const file = { name: 'old.toml', mimeType: 'application/toml', buffer: Buffer.from(`title = "caf\u00e9"\n${Array.from({ length: 300 }, (_, i) => `key${i} = ${i}`).join('\n')}\n`, 'latin1') };
      if (await session.openTool('toml-to-yaml') && await page.locator('#tool-form input[type=file]').count()) {
        await page.locator('#tool-form input[type=file]').first().setInputFiles(file);
        await start(page);
        await ended(page);
        assert.match(await page.locator('#result').textContent(), /caf\u00e9/);
      }
      await session.runTool('yaml-json', { input: 'a: ' + ']'.repeat(100000) });
      assert.match(await page.locator('#result .error').textContent(), /Unexpected flow-seq-end token.* at line 1, column 4/);
      await session.runTool('sql-formatter', { input: 'SHa256('.repeat(4000) });
      assert.match(await page.locator('#result .error').textContent(), /4,000 brackets are not closed/);
    },
  },
  {
    tool: 'html-to-markdown',
    name: 'tags without an end are read at once, and too many lists inside each other get a message',
    async run({ open }) {
      const session = await open(), { page } = session, read = async input => { const at = await session.openTool('html-to-markdown'); await put(field(at, 'input'), input); await start(at); await ended(at); return at.locator('#result').textContent(); };
      await read('<b><i>'.repeat(10000));
      assert.equal(await box(page).textContent(), '');
      assert.match(await read('<p>one</p>' + '<div><span></span></div>'.repeat(5000) + '<b><i></i><u> </u></b><div><p></p><a name="x"><b></b></a></div>two<img src="a.png" alt="b">'), /one\s+two!\[b\]\(a\.png\)/);
      assert.match(await read('<ul><li>a'.repeat(10000)), /stand inside each other, up to \d+ deep/);
      assert.match(await read('<ul><li>a'.repeat(30)), / {8,}[*-]\s+a/);
    },
  },
  {
    tool: 'html-article-extractor',
    name: 'the box shows a million characters of a long result, and an edit keeps the rest in the file',
    async run({ open }) {
      const page = await (await open()).openTool('html-article-extractor');
      await put(field(page, 'input'), `<article><h1>Top</h1>${'<p>Some words in a line of eighty characters, over and over again, up to the end.</p>'.repeat(30000)}<p>The last line</p></article>`);
      await start(page);
      await page.locator('[data-hidden-part]').waitFor();
      const saved = () => page.locator('#result a.download-link').first().evaluate(async link => { const text = await (await fetch(link.href)).text(); return [text.length, text.slice(0, 7), text.trim().slice(-13)]; });
      const [length, first, last] = await saved(), hidden = async () => Number((await page.locator('[data-hidden-part]').textContent()).match(/last ([\d,]+) char/)[1].replaceAll(',', ''));
      assert.deepEqual([first.trim(), last], ['# Top', 'The last line']);
      const shown = await box(page).evaluate(node => node.textContent.length);
      assert.ok(shown > 900000 && shown <= 1000000, String(shown));
      assert.equal(shown + await hidden(), length);
      const before = await page.locator('#result a.download-link').first().evaluate(link => link.href);
      await box(page).evaluate(node => { node.focus(); getSelection().setPosition(node.firstChild, 0); document.execCommand('insertText', false, 'NEW '); });
      await page.waitForFunction(old => document.querySelector('#result a.download-link').href !== old, before);
      assert.deepEqual(await saved(), [length + 4, 'NEW # T', 'The last line']);
      for (const more of [1, 2]) await page.locator('[data-hidden-part] button').evaluate(button => button.click());
      await page.locator('[data-hidden-part]').waitFor({ state: 'detached' });
      assert.equal(await box(page).evaluate(node => node.textContent.trim().slice(-13)), 'The last line');
    },
  },
  {
    tool: 'text-suite',
    name: 'Text Studio leaves the page free while it reads a text, stops on request, and does not wrap words without an end',
    async run({ open }) {
      const page = await (await open()).openTool('text-suite'), editor = page.locator('[data-editor]'), wrap = page.locator('[data-wrap-toggle]');
      await editor.waitFor();
      await put(editor, `First line\n${'QUJD+/abcd12'.repeat(30000)}\nLast line`);
      assert.deepEqual([await wrap.isChecked(), await editor.evaluate(node => node.wrap)], [false, 'off']);
      await page.locator('[role=status]', { hasText: 'Wrap is off, because line 2' }).waitFor();
      await wrap.evaluate(input => input.click());
      await put(editor, `First line\n${'QUJD+/abcd12'.repeat(30000)}x\nLast line`);
      assert.equal(await editor.evaluate(node => node.wrap), 'soft');
      await put(editor, 'Some words');
      await put(editor, 'QUJD+/abcd12'.repeat(30000));
      assert.equal(await editor.evaluate(node => node.wrap), 'off');
      await put(editor, '/*a'.repeat(100000) + ' ');
      await page.locator('[data-mode-preview]').click();
      await stopWhenShown(page.locator('[data-stop-work]'));
      await page.locator('[data-preview-view]', { hasText: 'The preview was stopped.' }).waitFor();
      await page.locator('[data-mode-edit]').click();
      await put(editor, '# Short');
      assert.equal(await editor.evaluate(node => node.wrap), 'soft');
      await page.locator('[data-mode-preview]').click();
      await page.locator('[data-preview-view] h1', { hasText: 'Short' }).waitFor();
      assert.equal(await page.locator('[data-stop-work]').isVisible(), false);
    },
  },
  {
    tool: 'yaml-json',
    name: 'long rows of one sign and long words in Arabic are laid out at once, in fields, results, messages and Text Studio',
    async run({ open }) {
      const session = await open();
      for (const [id, text, wraps] of [['yaml-json', '='.repeat(60000), true], ['yaml-json', '\u0628'.repeat(50000), false], ['css-formatter', '$'.repeat(60000), true], ['css-formatter', '\u0628'.repeat(50000), false], ['markdown-preview', '$'.repeat(60000), true]]) {
        const page = await session.openTool(id), input = field(page, 'input');
        await put(input, text);
        await start(page);
        await ended(page);
        assert.ok((await page.locator('#result').textContent()).includes(text), id);
        assert.equal(await input.evaluate(node => node.wrap !== 'off'), wraps);
        assert.equal(await page.locator('#result > :is(.text-output, .error, .shown-document)').first().evaluate(node => getComputedStyle(node.querySelector('p') ?? node).whiteSpace !== 'pre'), wraps);
        await put(input, 'a: b');
        assert.equal(await input.evaluate(node => node.wrap), '');
      }
      const form = await session.openTool('word-counter');
      await put(field(form, 'input'), `A picture ${'QUJD'.repeat(100000)}`);
      assert.equal(await field(form, 'input').evaluate(node => node.wrap), 'off');
      await put(field(form, 'input'), 'QUJD'.repeat(10000));
      assert.equal(await field(form, 'input').evaluate(node => node.wrap), '');
      // The font changes with every word.
      for (const [id, text] of [['ascii-art', '['.repeat(50000)], ['bold-text-generator', 'a '.repeat(50000)], ['yaml-json', '\u0441\u043b\u043e\u0432\u043e '.repeat(50000)]]) {
        const page = await session.openTool(id);
        await put(field(page, 'input'), text);
        await start(page);
        await ended(page);
        assert.match(await page.locator('#result > .text-output').evaluate(node => node.style.fontFamily), /monospace$/, id);
      }
      const page = await session.openTool('text-suite');
      await put(page.locator('[data-editor]'), `${'='.repeat(60000)}\n${'\u0628'.repeat(50000)}\nend`);
      await page.locator('[role=status]', { hasText: 'Wrap is off' }).waitFor();
      const font = () => page.locator('[data-editor]').evaluate(node => node.style.fontFamily);
      assert.equal(await font(), '');
      await put(page.locator('[data-editor]'), '\u{1d41a} '.repeat(200000));
      assert.match(await font(), /Math/);
      await put(page.locator('[data-editor]'), 'short');
      assert.equal(await font(), '');
      assert.equal(await page.locator('[data-gutter-rows]').evaluate(node => node.offsetHeight > 0), true);
    },
  },
  {
    tool: 'markdown-preview',
    name: 'HTML and CSS that the browser cannot read in time get a message, and what it can read is shown soon',
    async run({ open }) {
      const session = await open(), long = 'https://a.a/'.repeat(12000);
      const tell = async (id, name, text) => {
        const page = await session.openTool(id);
        await put(field(page, name), text);
        await start(page);
        await ended(page);
        return (await page.locator('#result').textContent()).trim();
      };
      const open3 = '<b><i>'.repeat(60000), message = /elements in this text have no end tag, such as <\w+>.*Add the end tags/;
      for (const [id, name, text] of [['markdown-preview', 'input', '<x/>'.repeat(100000)], ['html-to-markdown', 'input', open3], ['html-article-extractor', 'input', open3], ['html-table-extractor', 'input', '<table><tr><td>'.repeat(30000)], ['alt-text-checker', 'input', '<b><img>'.repeat(60000)], ['html-playground', 'html', open3], ['svg-optimizer', 'input', '<g>'.repeat(100000)]]) assert.match(await tell(id, name, text), message, id);
      // The tab ended with these.
      for (const [id, name, text] of [['css-playground', 'css', 'a{'.repeat(25000)], ['css-playground', 'html', '<style>' + 'a{'.repeat(25000)], ['svg-optimizer', 'input', `<svg xmlns="http://www.w3.org/2000/svg"><style>${'a{'.repeat(25000)}</style></svg>`]]) assert.match(await tell(id, name, text), /More than 1,000 brackets/, id);
      assert.match(await tell('html-article-extractor', 'input', '<div><p>a'.repeat(6000)), /Article words6,?000/);
      assert.match(await tell('markdown-preview', 'input', '<p>'.repeat(60000)), /document\.html/);
      assert.match(await tell('markdown-to-pdf', 'input', long), /document\.pdf/);
      assert.match(await tell('epub-builder', 'title', '1,'.repeat(50000)), /1-1-1\.epub/);
      assert.match(await tell('og-image-maker', 'caption', 'a '.repeat(400000)), /its end is missing/);
    },
  },
  {
    tool: 'markdown-to-html',
    name: 'a long book is read in parts, with every element in its place',
    async run({ open }) {
      const page = await (await open()).openTool('markdown-to-html');
      const chapter = i => `# Part ${i}\n\nSome *text* <x-y onclick="a()">and <u>more</u></x-y>\n\n<!-- note -->\n\n- one\n- two\n\n<script>alert(1)</script>\n`;
      await put(field(page, 'input'), Array.from({ length: 4000 }, (_, i) => chapter(i)).join('\n'));
      await start(page);
      await ended(page);
      const file = await page.locator('#result a.download-link').first().evaluate(async link => (await fetch(link.href)).text());
      const parts = file.slice(file.indexOf('<h1')).split(/(?=<h1)/);
      assert.equal(parts.length, 4000);
      for (const i of [0, 700, 1500, 3998]) assert.equal(parts[i].replace(/\s+/g, ' ').trim(), `<h1 id="part-${i}">Part ${i}</h1> <p>Some <em>text</em> and <u>more</u></p> <ul> <li>one</li> <li>two</li> </ul>`);
      assert.equal(await page.locator('#result .shown-document h1').count(), 4000);
    },
  },
];
