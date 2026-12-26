// Markdown with long pictures in the text, and Mermaid diagrams with many empty lines.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Lexer, marked } from 'marked';
import { leanDiagram } from '../../src/shared/diagram.js';
import { markdownToDocx } from '../../src/shared/docx.js';
import { languageOf } from '../../src/shared/epub.js';
import { markdownLinks } from '../../src/shared/extract-mail.js';
import { splitFrontmatter } from '../../src/shared/frontmatter.js';
import { lexMarkdown, shortenLong } from '../../src/shared/long-words.js';
import { processorTime } from './processor-time.mjs';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${'<rect width="2" height="2" transform="rotate(45 5 5)" fill="rgb(1,2,3)"/>'.repeat(40)}<text>*a* [b] &amp; c</text></svg>`;
const base64 = 'data:image/png;base64,' + 'iVBORw0KGgo+AB/c'.repeat(300) + '==';
const coded = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
const raw = 'data:image/svg+xml;utf8,' + svg.replaceAll('"', "'");
const documents = [base64, coded].flatMap(address => [
  `![a](${address})`, `![a](${address} "t")`, `![a](<${address}>)`, `[![a](${address})](https://example.org/a)`, `**b ![a](${address}) b**`,
  `[x][r] ![a][r]\n\n[r]:\n   ${address} 'T'\n`, `<img src="${address}">`, `text <img alt=x src='${address}'> text`,
  `| a | b |\n|---|---|\n| ![a](${address}) | y |`, `- ![a](${address})\n- two`, `# ![a](${address}) Title`,
]).concat(
  // As plain text and code, where only a word without punctuation is long enough to take out.
  '```\n' + base64 + '\n```\n', '`' + base64 + '`', base64,
  `<img src=${base64} alt="a">`, `<img src="${raw}" alt="r">`, `x <img src="${raw}"> y`,
  `text <svg viewBox="0 0 9 9"><path d="${'M1 2 L3 4 '.repeat(500)}" style="${'fill:red;'.repeat(200)}"/></svg> more\n\n<div>\n<svg><path d="${'M1\n2 '.repeat(500)}"/></svg>\n</div>\n`,
  `a ${'x'.repeat(5000)} b ${'y'.repeat(2000)}@example.com https://example.org/${'q'.repeat(3000)}. end`,
  // Headings underlined with === or ---, and what only looks like one.
  'Title\n===\n\ntwo\nlines  \n  --- \n> quote\n===\n\n- item\n---\ntext\n= x\ntext\n\n===\n', 'a\u2028b\n===\n', 'a\n```\n===\n```\n', 'a\n| b |\n|---|\n', '    code\n===\n',
);
// As marked alone reads them: before the first use of lexMarkdown, which changes one of its patterns.
const expected = documents.map(source => marked.parse(source));

test('Markdown with long addresses taken out is read as marked reads the whole text', () => {
  documents.forEach((source, i) => {
    assert.equal(marked.parser(lexMarkdown(Lexer, source)), expected[i], source.slice(0, 40));
    // The line breaks in a value stay, and with them its short lines.
    assert.ok(shortenLong(source).text.replaceAll('M1\n2 ', '').length < 400, source.slice(0, 40));
  });
});

test('a paragraph of 16 million characters is read, in one line and in many', () => {
  const start = processorTime();
  for (const text of ['some words here '.repeat(1e6), 'some words here\n'.repeat(1e6), `${'some words here\n'.repeat(1e6)}===\n`]) {
    const [first, ...more] = lexMarkdown(Lexer, text);
    assert.deepEqual([first.type, more.length, first.raw.length], [text.endsWith('===\n') ? 'heading' : 'paragraph', 0, text.length]);
  }
  assert.ok(processorTime() - start < 20000, 'reading the paragraphs takes too long');
});

test('pictures of 20 million characters in Markdown are read, also several and as reference links', async () => {
  const data = 'data:image/png;base64,' + 'iVBORw0KGgo+AB/c'.repeat(1.25e6);
  const source = `# Title\n\nText ![one](${data}) and <img src="${data}"> [two](${data})\n\n![three][r]\n\n[r]: ${data}\n`;
  const start = processorTime();
  const html = marked.parser(lexMarkdown(Lexer, source));
  assert.equal(html.split(data).length - 1, 4);
  assert.deepEqual(markdownLinks(source).map(link => link.url === data), [true]);
  const { files } = await markdownToDocx(source);
  assert.match(files['word/document.xml'], /Title[\s\S]*Text /);
  assert.ok(files['word/document.xml'].length < 5000, 'a picture is written as its description');
  assert.ok(processorTime() - start < 20000, 'reading the pictures takes too long');
});

test('an unquoted picture and a drawing with a long path do not stop a Word document', async () => {
  const { files } = await markdownToDocx(`<p>one <img src=data:image/png;base64,${'A'.repeat(2e7)} alt=two></p>\n\n<svg><path d="${'M1 2 '.repeat(4e6)}"/></svg>\n\nthree`);
  assert.match(files['word/document.xml'], /one[\s\S]*two[\s\S]*three/);
});

test('a picture among the settings of a document is read', async () => {
  const data = 'data:image/png;base64,' + 'A'.repeat(2e7);
  const [settings, body] = await splitFrontmatter(`---\ncover: ${data}\ntitle: T\n---\ntext`);
  assert.equal(settings.cover, data);
  assert.equal(settings.title, 'T');
  assert.equal(body, 'text');
});

test('the letters of a picture say nothing about the language of a book', () => {
  assert.equal(languageOf(`Привет, это книга о море.\n\n![море](data:image/png;base64,${'A'.repeat(2e7)})`), 'ru');
});

const many = '\n'.repeat(20000), lines = '    \n'.repeat(4000);

test('a diagram with many empty lines loses them, but not inside of its texts', () => {
  const texts = ['A["one', '', 'two"] --> B[three', '', 'four]', 'B -->|five', '', 'six| C', 'C -- seven', '', 'eight --> D{nine', '', 'ten}'];
  for (const filler of [many, lines]) {
    const { source } = leanDiagram(`flowchart LR\n${filler}${texts.join('\n')}\n${filler}D --> E\n`);
    assert.equal(source, `flowchart LR\n${texts.join('\n')}\nD --> E`);
  }
  assert.equal(leanDiagram(`stateDiagram-v2\n${many}A --> B\nnote right of A\n  one\n\n  two\nend note`).source, 'stateDiagram-v2\nA --> B\nnote right of A\n  one\n\n  two\nend note');
  // In Markdown between backticks an empty line shows nothing, and neither does one in the description for screen readers.
  assert.equal(leanDiagram(`flowchart LR\n  A["\`one${many}two\`"]\naccDescr {\n${many}}`).source, 'flowchart LR\n  A["`one\ntwo`"]\naccDescr {\n}');
  assert.equal(leanDiagram(`sequenceDiagram\nA->>B: 5" pipe${many}B->>A: hi`).source, 'sequenceDiagram\nA->>B: 5" pipe\nB->>A: hi');
  assert.equal(leanDiagram(`${' '.repeat(2e7)}flowchart LR${many}A`).source.trim(), 'flowchart LR\nA');
  assert.equal(leanDiagram('treemap-beta\n"a"\n    \n    "b": 1').source, 'treemap-beta\n"a"\n\n    "b": 1');
  assert.equal(leanDiagram(`flowchart LR\n  A${' '.repeat(40000)}--> B${' '.repeat(40000)}`).source, 'flowchart LR\n  A --> B');
  const long = 'flowchart LR\n' + many.repeat(100) + 'A', start = processorTime();
  assert.equal(leanDiagram(long).source, 'flowchart LR\nA');
  assert.ok(processorTime() - start < 6000, 'two million empty lines take too long');
});

test('an ordinary diagram stays as it is', () => {
  const text = '---\ntitle: T\n---\nflowchart LR\n\n  A --> B\n\n\n  B --> C\n    \nsubgraph one\n  D\nend';
  // Only a line of spaces alone becomes an empty one.
  assert.equal(leanDiagram(text).source, text.replace('\n    \n', '\n\n'));
});

test('the line numbers in messages of Mermaid are those of the text', () => {
  const number = (text, message, extra) => leanDiagram(text).restore(Object.assign(new Error(message), extra));
  // Mermaid reads and counts from the first line that holds more than settings, comments and empty lines.
  const text = '---\ntitle: T\n---\n\n%% one\n%%{init: {}}%%\nflowchart LR\n%% two\n\n  A --> B\n  B -->|| C';
  assert.equal(leanDiagram(text).source, '---\ntitle: T\n---\n%%{init: {}}%%\nflowchart LR\n\n  A --> B\n  B -->|| C');
  assert.equal(number(text, 'Parse error on line 4:'), 'Parse error on line 11:');
  assert.equal(number(text, 'Parse error on line 2, column 3: Line 1'), 'Parse error on line 9, column 3: Line 7');
  assert.equal(number(`flowchart LR${many}  A -->|| B`, 'Parse error on line 2:'), 'Parse error on line 20001:');
  // A mistake in the settings of a shape shows its lines, and counts the three of the settings of the diagram.
  assert.equal(number(text, 'bad (7:3)\n\n 6 | x\n 7 | y\n-----^', { hash: {} }), 'bad (11:3)\n\n 10 | x\n 11 | y\n-----^');
});
