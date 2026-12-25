import assert from 'node:assert/strict';
import { test } from 'node:test';
import { headingIds, htmlToMarkdown, markdownTable } from '../../src/shared/render.js';
import { markdownToDocx, xmlText } from '../../src/shared/docx.js';
import { textFileField } from '../../src/shared/open-text.js';
import { localDate } from '../../src/tools/schema.js';
import { tools } from '../../src/tools/text.js';

test('LK-657 heading anchors follow GitHub', () => {
  // Left: heading text. Right: the anchor GitHub gives to it.
  const known = [
    ["Don't Panic", 'dont-panic'], ['Café & Crème', 'café--crème'], ['snake_case_name', 'snake_case_name'], ['Node.js 22.13+', 'nodejs-2213'],
    ['1.0.0 / 2024-01-31', '100--2024-01-31'], ['What’s new?', 'whats-new'], ['Привет, мир!', 'привет-мир'], ['日本語 テスト', '日本語-テスト'], ['  Spaces  inside ', 'spaces--inside'],
  ];
  for (const [heading, id] of known) assert.equal(headingIds()(heading), id);
  const next = headingIds();
  assert.deepEqual(['Intro', 'Intro', 'Intro-1', 'Intro', 'Intro 2'].map(next), ['intro', 'intro-1', 'intro-1-1', 'intro-2', 'intro-2-1']);
});

test('LK-247 LK-666 Markdown tables escape cells and may have a blank header', () => {
  assert.equal(markdownTable([['a|b', 'c\nd'], ['1']], { align: ['', 'right'] }), '| a\\|b | c<br>d |\n| ---- | -----: |\n| 1    |        |');
  assert.equal(markdownTable([['x']], { header: false }), '|     |\n| --- |\n| x   |');
});

test('LK-247 backslashes before a bar keep the cell in one piece', async () => {
  const { marked } = await import('marked');
  const shown = (cell, options) => {
    const [table] = marked.lexer(markdownTable([['re', 'x'], [cell, '2']], options));
    return table.rows[0].map((entry) => marked.parseInline(entry.text));
  };
  for (const cell of ['a|b', 'a\\|b', 'a\\\\|b', '\\|', '||', 'a\\\\\\|\\|b']) assert.deepEqual(shown(cell), [cell, '2']);
  // Cells that are Markdown already have two backslashes for each one shown.
  assert.deepEqual(shown('a\\\\|b', { escaped: true }), ['a\\|b', '2']);
});

const words = (xml) => [...xml.matchAll(/<w:p[ >].*?<\/w:p>/gs)].map(([part]) => [...part.matchAll(/<w:t [^>]*>([^<]*)|<w:(br|tab)\/>/g)].map(([, text, mark]) => text ?? (mark === 'tab' ? '\t' : '\n')).join(''));

test('LK-249 Word export keeps every character of ordinary text', async () => {
  const { files } = await markdownToDocx('2 * 3 * 4\n\n`x*y*z` snake__case__x &copy; &#8364;\n\n1. a\n2. b\n   - c\n\n- [x] done\n\n| h |\n| - |\n| 1 |\n\n```\n* code *\n\n  x\n```');
  assert.deepEqual(words(files['word/document.xml']), ['2 * 3 * 4', 'x*y*z snake__case__x © €', '1.\ta', '2.\tb', '•\tc', '•\t☑ done', 'h', '1', '* code *', '', '  x']);
  assert.match(files['word/document.xml'], /Courier New[^>]*\/><\/w:rPr><w:t xml:space="preserve">x\*y\*z</);
});

test('LK-249 Word export numbers lists as Markdown does', async () => {
  for (const start of [0, 1, 7]) {
    const { files } = await markdownToDocx(`${start}. a\n${start + 1}. b`);
    assert.deepEqual(words(files['word/document.xml']), [`${start}.\ta`, `${start + 1}.\tb`]);
  }
});

test('LK-249 Word export keeps the address of HTML links and pictures', async () => {
  const read = async (source) => {
    const { files } = await markdownToDocx(source);
    const targets = Object.fromEntries([...files['word/_rels/document.xml.rels'].matchAll(/Id="(link\d+)"[^>]*Target="([^"]*)"/g)].map(([, id, target]) => [id, target]));
    const linked = [...files['word/document.xml'].matchAll(/<w:hyperlink r:id="([^"]*)">(.*?)<\/w:hyperlink>/g)].map(([, id, part]) => [words(`<w:p>${part}</w:p>`)[0], targets[id]]);
    return { lines: words(files['word/document.xml']), linked };
  };
  assert.deepEqual(await read('<a href="https://e.org/x">site</a> <img src="logo.png">'), { lines: ['site logo.png'], linked: [['site', 'https://e.org/x']] });
  assert.deepEqual(await read("Go <A class=x HREF='https://e.org/?a=1&amp;b=2'>**to** it</A> now <img src=l2.png alt=Logo>, <img alt=\"a > b\" src='c.png'/>"), {
    lines: ['Go to it now Logo (l2.png), a &gt; b (c.png)'], linked: [['to', 'https://e.org/?a=1&amp;b=2'], [' it', 'https://e.org/?a=1&amp;b=2']] });
  assert.deepEqual(await read('<p align="center">\n  <a href="https://ci.org"><img src="https://ci.org/b.svg" alt="Build"></a>\n  <img alt="" src="shot.png"><br>\n  text\n</p>'), {
    lines: ['Build (https://ci.org/b.svg) shot.png\ntext'], linked: [['Build (https://ci.org/b.svg)', 'https://ci.org/']] });
  // A link may enclose whole paragraphs. A tag without an address, or a comment, starts nothing.
  assert.deepEqual(await read('<a href="https://e.org">\n\nwrapped\n\n</a>\n\n<a name="x"></a>after <!-- <a href="https://no.org"> -->end'), { lines: ['wrapped', 'after end'], linked: [['wrapped', 'https://e.org/']] });
  // Word cannot open addresses inside the Markdown's own folder.
  assert.deepEqual(await read('[Guide](docs/a.md), <a href="docs/b.md">more</a>, [b.md](b.md), [up](#top), <a href="javascript:x()">run</a>'), { lines: ['Guide (docs/a.md), more (docs/b.md), b.md, up, run'], linked: [] });
  assert.deepEqual(await read('<table><tr><td>a</td><td></td><td>b</td></tr>\n<tr><td>c</td></tr></table>\n\n<video src="https://v.org/v.mp4"></video>\n\n<pre>\n  x\n    y\n</pre>'), {
    lines: ['a\t\tb\nc', 'https://v.org/v.mp4', '  x\n    y'], linked: [['https://v.org/v.mp4', 'https://v.org/v.mp4']] });
});

test('LK-673 Word export drops characters that XML forbids', async () => {
  assert.equal(xmlText('a\u0002\u001b\ud83db\u{1f600}<&\uffff\t'), 'ab\u{1f600}&lt;&amp;\t');
  const { files } = await markdownToDocx('Page one\fPage two\n\n```\na\u0000\u000bb\n```');
  for (const xml of Object.values(files)) assert.doesNotMatch(xml, /[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/);
  assert.equal(words(files['word/document.xml'])[0], 'Page one\nPage two');
});

test('LK-483 the opened file replaces the text box only in tools that read text', () => {
  const field = (accept, extra) => textFileField([{ id: 'input', type: 'textarea' }, { id: 'files', type: 'files', accept, ...extra }]);
  assert.equal(field('.md,.markdown,.txt')?.id, 'files');
  assert.equal(field('.svg,image/svg+xml')?.id, 'files');
  for (const accept of ['', 'image/*', 'application/zip,.zip', '.cbor,.bin']) assert.equal(field(accept), undefined);
  assert.equal(field('.pem,.crt,.key,.txt')?.id, 'files');
  assert.equal(field('.csv', { multiple: true }), undefined);
  assert.equal(textFileField([{ id: 'files', type: 'files', accept: '.csv' }]), undefined);
});

test('LK-667 frontmatter is only removed when it is frontmatter', async () => {
  const remove = (input) => tools['markdown-frontmatter'].run({ input, mode: 'Remove frontmatter', title: '', author: '', tags: '' });
  for (const kept of ['---\n\nSection one\n\n---\n\nSection two', '---\n- a\n- b\n---\nText', '---\ntitle: open', 'Text\n---\na: 1\n---\n']) assert.equal(await remove(kept), kept);
  assert.equal(await remove('---\r\ntitle: a\r\n---\r\nBody'), 'Body');
  assert.equal(await remove('---\n---\nBody\n---\nmore'), 'Body\n---\nmore');
  // Mistakes in the YAML do not matter as long as the block looks like settings.
  for (const block of ['title: My post: part 2', 'title: a\ntags:\n\t- a', 'title: *Hello* world', 'title: a\ntitle: b', 'title: a\n\n# note\nog:title: b: c\r\n\r\n  more', 'Überschrift: a: b',
    '# Site settings\ntitle: My post: part 2', '# one\r\n  # two\r\n\r\n# three\r\ntitle: a: b\r\n\r\n# last: x']) {
    assert.equal(await remove(`---\n${block}\n---\n\nBody`), '\nBody', block);
    const set = await tools['markdown-frontmatter'].run({ input: `---\n${block}\n---\nBody`, mode: 'Set frontmatter', title: 'New', author: '', tags: '' });
    assert.match(set.text ?? set, /^---\r?\n(?:\s*#[^\n]*\n|\s*\n)*title: New\r?\n(?:#[^\n]*\n|\s*\n)*date: [\d-]+\r?\n---\r?\nBody$/, block);
  }
  for (const kept of ['---\nNote: a\n\nSome prose.\n\n---\n\nBody', '---\nSee: a: b\n\n# Part\n\n- one\n---\nBody',
    '---\n# Heading\n\nSome prose: with *this*: here\n---\nBody', '---\n# Heading\nSome prose: a: b\n---\nBody', '---\n# One\n\n# Two\n\n\t- x: y: z\n---\nBody']) assert.equal(await remove(kept), kept);
});

test('LK-241 text that looks like a tag or an entity is escaped, everything else is not', async () => {
  const { marked } = await import('marked');
  const cases = {
    'a < b, 3 <4, AT&T, R & D, &copy no': 'a < b, 3 <4, AT&T, R & D, &copy no',
    '<br> </b> <!-- x --> <?php &amp; &#60; &#x3C;': '\\<br> \\</b> \\<!-- x --> \\<?php \\&amp; \\&#60; \\&#x3C;',
    'http://host/<id> https://host/a?b=1&c=2': 'http\\://host/\\<id> https://host/a?b=1&c=2',
    'www.e.org/&lt;': 'www\\.e.org/\\&lt;',
  };
  const html = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  const words = (page) => page.replace(/<[^>]*>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&').trim();
  for (const [text, markdown] of Object.entries(cases)) {
    assert.equal(await htmlToMarkdown(`<p>${html(text)}</p>`), markdown);
    assert.equal(words(await marked.parse(markdown)), text);
    assert.equal(await htmlToMarkdown(`<p>${html(text)}</p>`, { plain: true }), text);
  }
  assert.equal(await htmlToMarkdown('<p>&lt;<b>i</b>&gt; &amp;<b>lt;</b></p>'), '\\<**i**\\> \\&**lt;**');
});

test('LK-934 localDate uses the local calendar day', () => {
  assert.equal(localDate(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  assert.equal(localDate(new Date(2026, 11, 31, 0, 1)), '2026-12-31');
});
