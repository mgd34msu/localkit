// Texts that no person writes, such as thousands of brackets or a table with thousands of equal names, for the parts of LocalKit and
// the libraries that read them. Twice the text may take about twice the time, or a message comes at once.
import './windows-1252.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseYAML, readYAMLStream } from '../../src/shared/numbers.js';
import { readCommand, takeVariables } from '../../src/shared/quote.js';
import { frontmatterNote, splitFrontmatter } from '../../src/shared/frontmatter.js';
import { cannotWrap, nextLongWord, steadyFont } from '../../src/shared/direction.js';
import { checkCSS, checkMarkup } from '../../src/shared/markup-depth.js';
import { wrapLines } from '../../src/shared/text-lines.js';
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
  await assertEven(count => '(a'.repeat(count), quiet(format), 160000, 'sql-formatter'); // Below that, the time grows in steps with the memory it needs.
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
  // The font changes with every word.
  assert.equal(cutPlace('слово '.repeat(200000)), SHOWN / 10);
  assert.equal(cutPlace('x' + '😀'.repeat(1000000)), SHOWN - 1);
});

test('HTML and CSS that no browser reads in time get a message with the line, and other texts none', async () => {
  const refused = (markup, options) => { try { checkMarkup(markup, options); return ''; } catch ({ message }) { return message; } };
  assert.equal(refused('<p>a\n<b>' + '<x/>'.repeat(30000)), '30,001 elements in this text have no end tag, such as <x> in line 2. Add the end tags and try again.');
  assert.equal(refused('<x/>'.repeat(30000), { lines: false }), '30,000 elements in this text have no end tag, such as <x>. Add the end tags and try again.');
  // Each of these is open in every later paragraph.
  assert.match(refused(Array.from({ length: 3000 }, (_, i) => `<p><font size=${i}>`).join('')), /^3,000 elements/);
  assert.equal(refused('<p><font size=2>'.repeat(3000)), '');
  // No end tag is needed, or it is there.
  for (const text of ['<p>a<br><img src=a>', '<li>a', '<tr><td>a', '<b>a</b>', '<DIV>a</div >', '<svg><path d="M1 1"/><g/></svg>', '<svg/>', '<!-- <b> -->', '<script>"<b>"</script>', '<title><b></title>', '<style>a{b:c}</style>', 'a < b ']) assert.equal(refused(text.repeat(30000)), '', text);
  const styles = css => { try { checkCSS(css); return ''; } catch ({ message }) { return message; } };
  assert.equal(styles('b{}\n' + 'a{'.repeat(3000)), 'More than 1,000 brackets stand inside each other in this CSS. The first is { in line 2. Is its end missing?');
  assert.equal(refused('<p>\n<style>\n' + ':is('.repeat(3000)), 'More than 1,000 brackets stand inside each other in this CSS. The first is ( in line 3. Is its end missing?');
  for (const css of ['a{b:c}', '/*{*/', 'a::before{content:"{"}', 'a{b:url(x{y)}', '\\{', '@media all{a{b:rgb(1,2,3)}}']) assert.equal(styles(css.repeat(3000)), '', css);
  const read = quiet(checkMarkup), readCSS = quiet(checkCSS);
  for (const unit of ['<a', "<a b='", '<style>', '<!--', '<b x=1>', '</a>']) await assertEven(count => unit.repeat(count), read, 40000, unit);
  for (const unit of ['url(', '"', '/*', "a{b:'"]) await assertEven(count => unit.repeat(count), readCSS, 40000, unit);
});

test('a text too long for its picture is wrapped only as far as it can show', () => {
  let measured = 0;
  const measure = part => { measured++; return part.length; };
  assert.deepEqual(wrapLines('one two\nthree fourfive', 5, measure), ['one', 'two', 'three', 'fourf', 'ive']);
  measured = 0;
  const lines = wrapLines('ab '.repeat(50000), 5, measure, 20);
  assert.deepEqual([lines.length > 20, lines.length < 25, lines[0], measured < 200], [true, true, 'ab ab', true]);
  assert.ok(wrapLines('a'.repeat(100000), 5, measure, 20).length < 25);
});

test('long words are found, and texts that a browser cannot wrap in time', async () => {
  const text = 'a ' + 'b'.repeat(30) + ' c ' + 'd'.repeat(40);
  const [from, to] = nextLongWord(text, 20);
  assert.equal(text.slice(from, to), 'b'.repeat(30));
  assert.equal(text.slice(...nextLongWord(text, 20, to)), 'd'.repeat(40));
  assert.ok(!nextLongWord('some short words', 20));
  assert.equal(Boolean(cannotWrap('\u0628'.repeat(6000))), true);
  assert.equal(cannotWrap('short\n' + 'слово '.repeat(9000)), true);
  assert.deepEqual(['слово ', '\u{1d41a} ', '中文 word ', '😀 '].map(unit => steadyFont(unit.repeat(9000)).match(/Math|YaHei|Emoji|^monospace$/)?.[0]), ['monospace', 'Math', 'YaHei', 'Emoji']);
  assert.equal(steadyFont('слово '.repeat(7000)), '');
  for (const other of ['a'.repeat(6000), '\u0628\u0628 '.repeat(6000), 'слово '.repeat(7000), 'слово\n'.repeat(20000), 'word '.repeat(100000), 'short']) assert.equal(Boolean(cannotWrap(other)), false);
});
