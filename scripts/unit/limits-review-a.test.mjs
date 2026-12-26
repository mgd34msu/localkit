// What the limits for long texts and patterns must not change.
import './asset-urls.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Lexer, marked } from 'marked';
import { markdownToDocx } from '../../src/shared/docx.js';
import { languageOf } from '../../src/shared/epub.js';
import { splitFrontmatter } from '../../src/shared/frontmatter.js';
import { lexMarkdown } from '../../src/shared/long-words.js';
import { tools } from '../../src/tools/text.js';

const path = 'M10 20 L30 40 '.repeat(20) + '\n', drawing = path.repeat(20);
const documents = [
  // A drawing over many lines, whose tag ends a paragraph or does not.
  `<path d="${drawing}"/>\n*behind it*\n`, `text\n<path d="${drawing}"/>\n*behind it*\n`, `<div title="${drawing}">\n*inside*\n\n*after*\n</div>\n`,
  `- item\n  <path d="${drawing}"/>\n  *more*\n`, `\\<b title="${drawing}">*x*`, `| a |\n|---|\n| <path d="${drawing}"/> |\n`,
];
const expected = documents.map(source => marked.parse(source));
test('a long value over several lines leaves the paragraphs as marked reads them', () => {
  documents.forEach((source, i) => assert.equal(marked.parser(lexMarkdown(Lexer, source)), expected[i], source.slice(0, 20)));
});

test('long texts in the settings of a document keep their quotes, escapes and numbers', async () => {
  const long = 'fill:red;'.repeat(200), base64 = 'iVBORw0KGgo'.repeat(200);
  const [data] = await splitFrontmatter(`---\ndouble: "<a style=\\"${long}\\u00e9\\">"\nsingle: '<a style="${long}it''s">'\npicture: "data:image/png;base64,${base64}"\nhash: ${'7'.repeat(1200)}\n---\ntext`);
  assert.equal(data.double, `<a style="${long}é">`);
  assert.equal(data.single, `<a style="${long}it's">`);
  assert.equal(data.picture, `data:image/png;base64,${base64}`);
  assert.equal(String(data.hash), '7'.repeat(1200));
  assert.notEqual(typeof data.hash, 'string');
});

test('the language of a book is found beside a picture over several lines', () => {
  assert.equal(languageOf(`Привет, это книга.\n<img src="data:image/png;base64,\n${`${'A'.repeat(76)}\n`.repeat(2000)}">`), 'ru');
});

test('the recipe scaler scales names in a column far behind the amounts', async () => {
  const { run } = tools['recipe-scaler'], wide = ' '.repeat(40);
  const { text, stats } = await run({ recipe: `200 g${wide}flour\n${wide}1 1/2${wide}cups of milk\n1${wide}1/2 cups\n2${wide}-${wide}3 eggs${wide}\n1. `, factor: 2 }, {});
  assert.equal(text, `400 g${wide}flour\n${wide}3${wide}cups of milk\n3 cups\n4${wide}-${wide}6 eggs${wide}\n1. `);
  assert.deepEqual(stats, { Scaled: 4 });
});

test('a "<" in the address or text of a picture or link is kept in a Word document', async () => {
  const { files } = await markdownToDocx('<img alt="if a <b then" src="x.png"> and <a href="https://example.org/?q=<b">this</a>');
  assert.match(files['word/document.xml'], /if a &lt;b then/);
  assert.match(files['word/_rels/document.xml.rels'], /https:\/\/example\.org\/\?q=(?:%3Cb|&lt;b)"/);
});
