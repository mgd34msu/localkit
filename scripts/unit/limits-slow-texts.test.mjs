// Texts that no person writes, such as thousands of brackets or a table with thousands of equal names, for the parts of LocalKit and
// the libraries that read them. Twice the text may take about twice the time, or a message comes at once.
import './windows-1252.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseYAML, readYAMLStream } from '../../src/shared/numbers.js';
import { readCommand, takeVariables } from '../../src/shared/quote.js';
import { frontmatterNote, splitFrontmatter } from '../../src/shared/frontmatter.js';
import { tools as data } from '../../src/tools/data.js';
import { tools as developer } from '../../src/tools/developer.js';
import { tools as homelab } from '../../src/tools/homelab.js';
import { assertEven, processorTime } from './processor-time.mjs';

const defaults = item => Object.fromEntries(item.fields.map(field => [field.id, field.type === 'file' ? [] : field.value ?? '']));
const run = (item, values) => item.run({ ...defaults(item), ...values }, { progress() {} });
const timeOf = async work => { const start = processorTime(); await work(); return processorTime() - start; };
const quiet = work => async text => { try { await work(text); } catch { /* A message is fine. */ } };

test('thousands of equal or empty names of columns get their numbers without counting from 1 each time', async () => {
  await assertEven(count => '1,'.repeat(count), input => run(data['csv-to-ddl'], { input }), 500, 'csv-to-ddl');
  await assertEven(count => ','.repeat(count) + '\n' + 'a,'.repeat(count), input => run(data['csv-to-ddl'], { input }), 500, 'csv-to-ddl with empty names');
  await assertEven(count => 'id' + ',a'.repeat(count) + '\n1' + ',b'.repeat(count), text => run(data['csv-join'], { first: text, second: text, key: 'id' }), 300, 'csv-join');
});

test('numbers for repeated names of columns are those of version 1.2.0', async () => {
  const names = async input => (await run(data['csv-to-ddl'], { input })).text.match(/(?<=^\s+")[^"]+/gm);
  assert.deepEqual(await names('a,a,a_2,,,a\n1,2,3,4,5,6'), ['a', 'a_3', 'a_2', 'column_4', 'column_5', 'a_4']);
});

test('variables and commands with thousands of open brackets are read once', async () => {
  for (const unit of ['$(a', '${a', '$((a', '`a$(']) for (const [name, read] of Object.entries({ takeVariables, readCommand })) await assertEven(count => unit.repeat(count), quiet(read), 1000, `${name} ${unit}`);
  assert.ok(await timeOf(quiet(() => run(homelab['compose-generator'], { image: '$(a'.repeat(3000) }))) < 2000);
});

test('YAML with thousands of mistakes is read once, and the first mistake is named', async () => {
  for (const unit of [']', '{a', '"', '&a ', '- [', 'a: b: ', '[]']) await assertEven(count => unit.repeat(count), quiet(parseYAML), 1000, unit);
  await assert.rejects(parseYAML('a: 1\n' + ']'.repeat(30000)), /^YAMLParseError: Unexpected flow-seq-end token in YAML stream: "]" at line 2, column 1:\n\na: 1\n\]{79}…\n\^\n$/);
  await assert.rejects(parseYAML('a: ' + '['.repeat(50000)), /nested too deeply here, at line 1, column \d+/);
  // Every document of a file keeps its own list, and all of them are there.
  const documents = await readYAMLStream('a: ]\n---\nb: 1\nb: 2\nb: 3');
  assert.deepEqual(documents.map(({ errors }) => errors.map(({ code, linePos }) => [code, linePos[0].line])), [[['UNEXPECTED_TOKEN', 1]], [['DUPLICATE_KEY', 4], ['DUPLICATE_KEY', 5]]]);
  await assertEven(count => '__metadata:\n  version: 6\n' + ']'.repeat(count), quiet(input => run(developer['lockfile-analyzer'], { input })), 1000, 'lockfile-analyzer');
});

test('SQL with many open brackets gets a message at once, and other SQL is formatted as before', async () => {
  const format = (input, dialect = 'sql') => run(developer['sql-formatter'], { input, dialect });
  let message = '';
  assert.ok(await timeOf(() => assert.rejects(format('select 1,\n' + 'SHa256('.repeat(400)), error => { message = error.message; return true; })) < 1000);
  assert.equal(message, '400 brackets are not closed at the end of this SQL. The first is ( at line 2, column 7, the last ( at line 2, column 2800.');
  await assertEven(count => '(a'.repeat(count), quiet(format), 20000, 'sql-formatter');
  // Brackets in quotes and comments are none, whichever dialect reads them so.
  assert.match(JSON.stringify(await format(`select '${'('.repeat(100)}' -- ${'('.repeat(100)}`)), /SELECT/);
  assert.match(JSON.stringify(await format(`select [${'('.repeat(100)}] from a`, 'tsql')), /FROM/);
  await assert.rejects(format('select (1'), /The bracket \( at line 1, column 8 is not closed\./);
});

test('a mistake far down in long settings of a Markdown text is found in a few steps', async () => {
  const settings = Array.from({ length: 4000 }, (_, i) => `key${i}: value of the setting`), text = () => `---\n${settings.join('\n')}\n---\nText`;
  assert.equal(await frontmatterNote(text()), '');
  settings[2500] = 'key2500: "open';
  let note;
  assert.ok(await timeOf(async () => { note = await frontmatterNote(text()); }) < 12000);
  assert.match(note, /have a mistake on line 2502\./);
  assert.equal((await splitFrontmatter(text()))[1], 'Text');
  assert.match(await frontmatterNote('---\na: 1\nb: [1\nc: 2\n---\nText'), /on line 3\./);
});

test('Markdown that is too long or too deep for its reader gets a message with the line', async () => {
  const { markdownHTML, markdownLinks, markdownParts } = await import('../../src/shared/markdown.js');
  const long = `One\n\n[${'word '.repeat(1800000)}](a)`, deep = 'One\n\nTwo\n' + '> '.repeat(4000) + 'a';
  for (const read of [markdownHTML, markdownLinks]) assert.throws(() => read(long), { message: 'This Markdown could not be read. Line 3 holds a link, list or quote that is too long or nested too deeply.' });
  assert.throws(() => markdownHTML(deep), /Line 4 holds/);
  assert.deepEqual(markdownParts(['# A\n\n[x]\n', '[x]: https://example.org/']), ['<h1>A</h1>\n<p><a href="https://example.org/">x</a></p>\n', '']);
});

test('the tools that run in a worker exist, and long texts are cut at the end of a line for display', async () => {
  const { APART, withLongWork } = await import('../../src/shared/long-work.js'), { SHOWN, cutPlace } = await import('../../src/shared/shown-part.js');
  const modules = await Promise.all(['data', 'developer', 'devkit', 'homelab', 'playgrounds', 'text'].map(name => import(`../../src/tools/${name}.js`)));
  const all = Object.assign({}, ...modules.map(module => module.tools));
  for (const id of APART) assert.ok(all[id]?.run && !all[id].widget && !all[id].preview, id);
  // Without a page, as here and in the worker itself, they run at once.
  assert.equal(await withLongWork(all)['yaml-json'].run === all['yaml-json'].run, false);
  assert.match(JSON.stringify(await run(withLongWork(all)['yaml-json'], { input: 'a: ' + 'b'.repeat(5000) })), /b{5000}/);
  assert.equal(cutPlace('x'.repeat(SHOWN)), SHOWN);
  assert.equal(cutPlace(('x'.repeat(99) + '\n').repeat(20000)), SHOWN - 1);
  assert.equal(cutPlace('x' + '😀'.repeat(1000000)), SHOWN - 1);
});
