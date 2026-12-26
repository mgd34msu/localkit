import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const heading = (html) => html.match(/<title>(.*?)<\/title>/s)[1];
const markdown = 'Intro text.\n\n```sh\n# install it\nnpm i\n```\n\n';

// One run of a tool: the fields to fill in, and what the page has to show.
const cases = [
  ...Object.entries({ 'extract-urls': 'links', 'extract-emails': 'email addresses', 'extract-hashtags': 'hashtags', 'extract-mentions': 'mentions', 'extract-numbers': 'numbers', 'extract-phone-numbers': 'phone numbers', 'markdown-link-extractor': 'links' })
    .map(([id, name]) => [`${id} says when there is nothing to find`, id, { input: 'nothing here' }, { text: '', content: new RegExp(`No ${name} were found\\.`) }]),
  ['words with hyphens count as one', 'word-counter', { input: 'The state-of-the-art well-known mother-in-law came.' }, { stats: { Words: '5' } }],
  ['apostrophes beside a hyphen stay inside of the word', 'word-counter', { input: "A rock-'n'-roll band." }, { stats: { Words: '3' } }],
  ['two sides of paper, dough and dishes stay, and pieces for a pan are scaled', 'recipe-scaler', { recipe: '30 x 40 cm sheet of baking paper\n9 x 13-inch glass baker\n20 x 30 cm rectangle of puff pastry\n9 x 13 inch Pyrex\n10 x 25 cm tortillas for the pan\n10 x 12 cm ramekins', factor: 2 }, { stats: { Scaled: '2', 'Not scaled': '4' }, text: '30 x 40 cm sheet of baking paper\n9 x 13-inch glass baker\n20 x 30 cm rectangle of puff pastry\n9 x 13 inch Pyrex\n20 x 25 cm tortillas for the pan\n20 x 12 cm ramekins', content: /a size stays the same: “30 x 40 cm sheet of baking paper”/ }],
  ['an address with written signs is listed once', 'extract-emails', { input: '{"a":"j\\u00fcrgen@x.com"} jürgen@x.com' }, { text: 'jürgen@x.com' }],
  ['settings with a mistake are named beside the links', 'markdown-link-extractor', { input: '---\nurl: https://no.com\ntitle: a: b\n---\n[a](b)' }, { text: 'a\tb', content: /have a mistake on line 3/ }],
  ['a CSV with semicolons gets its columns', 'markdown-table-generator', { input: 'Stadt;Umsatz\nKöln;1.200,50\nBonn;900,00' }, { stats: { Rows: '2', Columns: '2' }, text: '| Stadt | Umsatz   |\n| ----- | -------- |\n| Köln  | 1.200,50 |\n| Bonn  | 900,00   |' }],
  ['semicolons can be chosen', 'markdown-table-generator', { input: 'a,b;c', delimiter: 'Semicolon' }, { text: '| a,b | c   |\n| --- | --- |' }],
  ['sorting keeps the line break at the end there', 'sort-lines', { input: 'b\na\nc\n' }, { text: 'a\nb\nc' }],
  ['the line break at the end is no line', 'line-counter', { input: 'b\na\nc\n' }, { stats: { Lines: '3' } }],
  ['numbered characters and the end of an address are no colors', 'extract-hex-colors', { input: '<p>Don&#8217;t &#169; 2026 &#1234;</p> see page.html#add' }, { text: '', content: /No colors were found\./, stats: { 'Colors found': '0' } }],
  ['a UUID in capital and in small letters is one', 'extract-uuids', { input: 'A 123E4567-E89B-12D3-A456-426614174000 a 123e4567-e89b-12d3-a456-426614174000' }, { stats: { 'UUIDs found': '1' }, table: [['123E4567-E89B-12D3-A456-426614174000', '2']] }],
  ['baking times and pans keep their size', 'recipe-scaler', { recipe: '10 min rest\n9 inch pan\n2 eggs', factor: 2 }, { text: '10 min rest\n9 inch pan\n4 eggs', content: /a time, a temperature or a size stays the same: “10 min rest”, “9 inch pan”/ }],
  ['words in quotes are no inches, and pieces with their size are scaled', 'recipe-scaler', { recipe: '2 "large" eggs\n2 x 10-inch tortillas\n4 x 25 cm tortillas\n9" pan', factor: 2 }, { stats: { Scaled: '3', 'Not scaled': '1' }, text: '4 "large" eggs\n4 x 10-inch tortillas\n8 x 25 cm tortillas\n9" pan' }],
  ['pans without a unit, months and temperatures stay', 'recipe-scaler', { recipe: '9 x 13 pan\n9 in x 13 in pan\n2 months in the freezer\n1 and a half hours\n350 F oven\n350 degrees F', factor: 2 }, { stats: { Scaled: '0', 'Not scaled': '6' }, text: '9 x 13 pan\n9 in x 13 in pan\n2 months in the freezer\n1 and a half hours\n350 F oven\n350 degrees F' }],
  ['code words with signs between them and spoken digits', 'nato-phonetic', { mode: 'NATO to text', input: 'Alpha-Bravo, Charlie One Niner' }, { text: 'abc19' }],
  ['words that are not in the alphabet are named', 'nato-phonetic', { mode: 'NATO to text', input: 'Alpha Hello' }, { text: 'ahello', content: /not code words: hello/ }],
];

export const checks = cases.map(([name, tool, values, wanted]) => ({
  tool,
  name,
  async run({ open }) {
    const session = await open({ plainHttp: true });
    const result = await session.runTool(tool, values);
    assert.equal(result.error, undefined);
    if (wanted.text !== undefined) assert.equal(result.text.replace(/\n$/, ''), wanted.text);
    if (wanted.table) assert.deepEqual(result.table, wanted.table);
    if (wanted.content) assert.match(result.content, wanted.content);
    for (const [key, value] of Object.entries(wanted.stats || {})) assert.equal(result.stats[key], value, key);
    assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
  },
}));

checks.push({
  tool: 'markdown-to-html',
  name: 'the title of a page is the text of its main heading',
  async run({ open }) {
    const session = await open({ plainHttp: true });
    const titles = {
      [markdown + '# **Real** title']: 'Real title',
      '# **Real** `title` [x](http://a.b)': 'Real title x',
      '## Part\n\nMain & more\n===========': 'Main &amp; more',
      '## Only *part*': 'Only part',
      '# ![](a.png)\n\n# Second': 'Second',
      '---\ntitle: From settings\n---\n# Heading': 'From settings',
      '> # Note\n> Read this first.\n\n# User manual': 'User manual',
      '- # In list\n\n# Real': 'Real',
      '> # Note\n\n## Part': 'Part',
      '> # Only note': 'Only note',
      '# LocalKit<br>Guide': 'LocalKit Guide',
      '---\ntitle: "  "\n---\n# H': 'H',
      [markdown]: 'LocalKit document',
    };
    for (const [input, title] of Object.entries(titles)) for (const id of input.startsWith('Intro') ? ['markdown-to-html', 'markdown-editor', 'markdown-preview'] : ['markdown-to-html']) {
      const { files } = await session.runTool(id, { input });
      const html = files[0].bytes.toString();
      assert.equal(heading(html), title, `${id}: ${input}`);
      if (id === 'markdown-to-html') assert.match(execFileSync('xmllint', ['--html', '--xpath', 'string(//title)', '-'], { input: html, stdio: ['pipe', 'pipe', 'ignore'] }).toString().trim(), new RegExp(title.replace('&amp;', '&')));
    }
    const slides = await session.runTool('markdown-slides', { input: '## Agenda\n\n---\n\n# **Real** title' });
    assert.equal(heading(slides.files[0].bytes.toString()), 'Real title');
    for (const [input, title] of Object.entries({ '> # Note\n> Read this first.\n\n# User manual': 'User manual', '# LocalKit<br>Guide': 'LocalKit Guide', '---\ntitle: "  "\n---\n# H': 'H', '---\ntitle: " Set "\n---\n# H': 'Set' })) {
      assert.equal(heading((await session.runTool('markdown-slides', { input })).files[0].bytes.toString()), title, input);
    }
  },
});

checks.push({
  tool: 'html-article-extractor',
  name: 'done and open tasks of an article stay apart',
  async run({ open }) {
    const session = await open({ plainHttp: true });
    const { text } = await session.runTool('html-article-extractor', { input: '<article><h1>T</h1><p>Some article text that is long enough.</p><ul><li><input type="checkbox" checked> done</li><li><label><input type="CHECKBOX" disabled> open</label></li><li><input type="text" value="x"><input type="radio">plain</li></ul><p><input type="checkbox"> Remember me</p></article>' });
    assert.deepEqual(text.trim().split('\n').filter((line) => line.startsWith('*')).map((line) => line.replace(/\s+/g, ' ')), ['* [x] done', '* [ ] open', '* plain']);
    assert.match(text, /^Remember me$/m);
  },
});

checks.push({
  tool: 'html-article-extractor',
  name: 'checkboxes that the page hides are no tasks',
  async run({ open }) {
    const session = await open({ plainHttp: true });
    const { text } = await session.runTool('html-article-extractor', { input: '<article><h1>FAQ</h1><p>Some article text that is long enough to be found.</p><ul><li><input type="checkbox" id="q" hidden><label for="q">Question</label><p>Answer</p></li><li>Text <input type="checkbox" style="color:red; DISPLAY : none!important"> more</li><li><input type="checkbox" style="visibility:hidden">menu</li><li><input type="checkbox" style="display:inline" checked> done</li></ul></article>' });
    assert.deepEqual(text.trim().split('\n').filter((line) => line.startsWith('*')).map((line) => line.replace(/\s+/g, ' ')), ['* Question', '* Text more', '* menu', '* [x] done']);
  },
});

checks.push({
  tool: 'markdown-to-html',
  name: 'a file name with a dot keeps its last part in the download and the title',
  async run({ open }) {
    const session = await open({ plainHttp: true }), files = [{ name: 'release 1.2.md', mimeType: 'text/markdown', buffer: Buffer.from('Text without a heading') }];
    for (const id of ['markdown-to-html', 'markdown-editor', 'markdown-preview']) {
      const { files: [file] } = await session.runTool(id, { files });
      assert.deepEqual([file.name, heading(file.bytes.toString())], ['release 1.2.html', 'release 1.2'], id);
    }
  },
});

checks.push({
  tool: 'markdown-link-extractor',
  name: 'the links are those that Markdown Preview shows below the settings',
  async run({ open }) {
    const session = await open({ plainHttp: true });
    for (const input of ['---\nNote: we meet on Friday,\nsee [agenda](https://a.example/).\nBring a pen.\n---\n[b](https://c.example/)', '---\n{"url":"https://no.com"}\n---\n[a](https://b.example/)',
      ...['- https://no.com', 'my title: https://no.com', 'last updated: 2026-01-05\nurl: https://no.com', '$schema: https://no.com', '  url: https://no.com', 'title:https://no.com', '@id: https://no.com', '? url\n: https://no.com'].map((settings) => `---\n${settings}\n---\n[a](https://b.example/)`)]) {
      const { files } = await session.runTool('markdown-preview', { input });
      const shown = Array.from(files[0].bytes.toString().matchAll(/<a [^>]*href="([^"]*)"/g), ([, url]) => url);
      assert.ok(shown.length);
      assert.deepEqual((await session.runTool('markdown-link-extractor', { input })).text.trim().split('\n').map((line) => line.split('\t')[1]), shown, input);
    }
  },
});

checks.push({
  tool: 'markdown-frontmatter',
  name: 'new settings stand inside of the block, also when it ends with dots, is indented or has a setting in the long form',
  async run({ open }) {
    const session = await open({ plainHttp: true });
    const day = await session.page.evaluate(() => new Date().toLocaleDateString('sv'));
    for (const [block, end, expected] of [
      ['title: A\ndraft: true', '...', 'title: B\ndraft: true\nauthor: Ann'],
      ['? title\n: A\ndraft: true', '---', 'title: B\ndraft: true\nauthor: Ann'],
      ['  title: A\n  draft: true', '---', '  title: B\n  draft: true\n  author: Ann'],
    ]) {
      const { text } = await session.runTool('markdown-frontmatter', { input: `---\n${block}\n${end}\n\n# Hello`, mode: 'Set frontmatter', title: 'B', author: 'Ann' });
      assert.equal(text, `---\n${expected}\n${/^ */.exec(expected)[0]}date: ${day}\n---\n\n# Hello`);
      const html = (await session.runTool('markdown-to-html', { input: text })).text;
      assert.match(html, /^\s*<h1[^>]*>Hello<\/h1>\s*$/);
    }
  },
});

// Recipes as version 1.1.0 stores them: without the name of the field that receives the text.
checks.push({
  tool: 'extract-emails',
  name: 'a recipe does not take the message that nothing was found for data',
  async run({ open }) {
    const session = await open({ plainHttp: true }), page = await session.openTool('extract-emails');
    const recipes = [['Lines', 'extract-emails', 'line-counter'], ['Words', 'extract-phone-numbers', 'word-counter'], ['Dates', 'extract-dates', 'word-counter'], ['Table', 'extract-emails', 'markdown-table-generator']];
    await page.evaluate((list) => localStorage.setItem('localkit:preferences', JSON.stringify({ recipes: list })), recipes.map(([title, ...steps], i) => ({ id: 'empty-' + i, title, text: title, steps: steps.map((id) => ({ id, values: {}, kind: 'auto' })), glyph: 'cyan', icon: 'layers' })));
    await page.goto(new URL('/#/recipes', page.url()).href);
    await page.reload();
    await page.locator('#recipe-input').fill('nothing here');
    for (const [i, [title, first]] of recipes.entries()) {
      await page.locator(`[data-recipe-run="empty-${i}"]`).click();
      await page.waitForFunction((name) => { const log = document.querySelector('#recipe-log')?.innerText || ''; return log.includes('Recipe: ' + name) && /Done\.|Failed/.test(log); }, title);
      const log = await page.locator('#recipe-log').innerText(), result = await page.locator('#recipe-result').innerText();
      assert.match(log, /No (email addresses|phone numbers|dates) were found\./, first);
      assert.doesNotMatch(result, /were found/, title);
      if (i < 3) assert.match(result, /Words\s*0/, title);
      if (!i) assert.match(result, /Lines\s*0/);
    }
  },
});

checks.push({
  tool: 'extract-urls',
  name: 'a text that is too long for the browser has an error in plain words',
  timeout: 90000,
  async run({ open }) {
    const page = await (await open()).openTool('extract-urls');
    // One link of 20 million characters. Safari reads it, Chromium and Firefox give up. WebKit on Linux needs minutes to show it
    // in a field, so the field is hidden.
    await page.evaluate(() => { const box = document.querySelector('#tool-form textarea'); box.style.display = 'none'; box.value = 'https://a.org/' + 'x'.repeat(2e7); box.dispatchEvent(new InputEvent('input', { bubbles: true })); });
    await page.locator('#tool-form #run').click();
    await page.waitForFunction(() => document.querySelector('#result')?.textContent.trim() && !document.querySelector('#tool-form')?.hasAttribute('aria-busy'), null, { timeout: 60000 });
    const said = await page.evaluate(() => document.querySelector('#result .error, #result [role=alert]')?.textContent.trim() ?? '');
    if (said) assert.equal(said, 'This is too much for the browser to work on at once. Try a smaller part of it.');
    else assert.equal(await page.evaluate(() => document.querySelector('#result').textContent.includes('https://a.org/xxx')), true);
  },
});
