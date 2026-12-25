import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const heading = (html) => html.match(/<title>(.*?)<\/title>/s)[1];
const markdown = 'Intro text.\n\n```sh\n# install it\nnpm i\n```\n\n';

// One run of a tool: the fields to fill in, and what the page has to show.
const cases = [
  ...Object.entries({ 'extract-urls': 'links', 'extract-emails': 'email addresses', 'extract-hashtags': 'hashtags', 'extract-mentions': 'mentions', 'extract-numbers': 'numbers', 'extract-phone-numbers': 'phone numbers', 'markdown-link-extractor': 'links' })
    .map(([id, name]) => [`${id} says when there is nothing to find`, id, { input: 'nothing here' }, { text: `No ${name} were found.` }]),
  ['words with hyphens count as one', 'word-counter', { input: 'The state-of-the-art well-known mother-in-law came.' }, { stats: { Words: '5' } }],
  ['a CSV with semicolons gets its columns', 'markdown-table-generator', { input: 'Stadt;Umsatz\nKöln;1.200,50\nBonn;900,00' }, { stats: { Rows: '2', Columns: '2' }, text: '| Stadt | Umsatz   |\n| ----- | -------- |\n| Köln  | 1.200,50 |\n| Bonn  | 900,00   |' }],
  ['semicolons can be chosen', 'markdown-table-generator', { input: 'a,b;c', delimiter: 'Semicolon' }, { text: '| a,b | c   |\n| --- | --- |' }],
  ['sorting keeps the line break at the end there', 'sort-lines', { input: 'b\na\nc\n' }, { text: 'a\nb\nc' }],
  ['the line break at the end is no line', 'line-counter', { input: 'b\na\nc\n' }, { stats: { Lines: '3' } }],
  ['numbered characters and the end of an address are no colors', 'extract-hex-colors', { input: '<p>Don&#8217;t &#169; 2026 &#1234;</p> see page.html#add' }, { text: 'No colors were found.', stats: { 'Colors found': '0' } }],
  ['a UUID in capital and in small letters is one', 'extract-uuids', { input: 'A 123E4567-E89B-12D3-A456-426614174000 a 123e4567-e89b-12d3-a456-426614174000' }, { stats: { 'UUIDs found': '1' }, table: [['123E4567-E89B-12D3-A456-426614174000', '2']] }],
  ['baking times and pans keep their size', 'recipe-scaler', { recipe: '10 min rest\n9 inch pan\n2 eggs', factor: 2 }, { text: '10 min rest\n9 inch pan\n4 eggs', content: /a time or a size stays the same: “10 min rest”, “9 inch pan”/ }],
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
  },
});
