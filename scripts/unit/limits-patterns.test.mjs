// No text can make LocalKit hang through one of its own regular expressions. The expressions are taken from the source and read by a
// matcher of our own that counts its steps, so the result is the same on every computer.
import './windows-1252.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatJSONC } from '../../src/shared/config-text.js';
import { readHolidays } from '../../src/shared/holidays.js';
import { pieceReader, withoutOpen, withoutOpenTags } from '../../src/shared/pieces.js';
import { systemdEnvironment } from '../../src/shared/quote.js';
import { shownNumber } from '../../src/shared/sheets.js';
import { cueLines } from '../../src/shared/subtitles.js';
import { idsOf, specificity } from '../../src/shared/svg.js';
import { tools } from '../../src/tools/text.js';
import { EVEN, checkedPatterns, measure, nameOf, problemOf } from './pattern-list.mjs';
import { collectPatterns } from './pattern-sources.mjs';
import { assertEven, processorTime } from './processor-time.mjs';

// Built while the program runs from parts that cannot be read from the source. The parts themselves are read where they are written.
const unread = ['shared/code-format.js', 'shared/epub.js', 'shared/extract.js', 'shared/long-words.js', 'shared/personal-data.js', 'shared/pieces.js', 'shared/subtitles.js', 'shared/svg-drawing.js', 'tools/developer.js', 'tools/regex-worker.js'];

const { found, unread: notRead } = collectPatterns();

test('no regular expression needs time that grows with the square of a long text', () => {
  assert.ok(found.length > 5000, `${found.length} expressions were found`);
  const known = checkedPatterns(), rest = new Map(found.map(pattern => [pattern.file + nameOf(pattern), pattern]).filter(([, pattern]) => !known.has(nameOf(pattern))));
  assert.deepEqual([...rest.values()].map(problemOf).filter(Boolean), [],
    'These expressions hang with a long text. Write them so that they read no part of a text twice, or see to it that the text is short and add them to `left` in pattern-list.mjs.');
});

test('every regular expression that cannot be read from the source is known', () => {
  assert.deepEqual([...new Set(notRead.map(({ file }) => file.replace(/^.*src\//, '')))].filter(file => !unread.includes(file)), []);
});

test('the matcher finds expressions that are known to be slow', () => {
  const rate = (source, flags = '', use) => measure({ source, flags, use }).rate;
  for (const [source, flags] of [['\\s+$', ''], ['<!--[^]*?-->', 'g'], ['^(a+)+$', ''], ['(?:a|b|ab)*c', ''], ['"(?:[^"\\\\]|\\\\.)*"', 'g'], ['\\d+(?=x)', ''], ['a.*b.*c', '']]) assert.ok(rate(source, flags) > EVEN, source);
  for (const [source, flags] of [['(?<!\\s)\\s+$', ''], ['^\\s+', ''], ['[^"]*"', 'y'], ['\\d{1,9}x', 'g'], ['a|b', 'g'], ['^a*b', '']]) assert.ok(!(rate(source, flags) > EVEN), source);
});

test('parts without an end are read once', () => {
  assert.equal(withoutOpen('<!--a--> <!--b', '<!--', '-->'), '<!--a--> \0!--b');
  assert.equal(withoutOpen('<!-->', '<!--', '-->'), '\0!-->');
  assert.equal(withoutOpen('[a] [b [c', '[', ']'), '[a] \0b \0c');
  assert.equal(withoutOpenTags('<a b=">">x</a> <b c="'), '<a b=">">x</a> \0b c="');
  assert.equal(withoutOpenTags('a < b <i'), 'a < b \0i');
  const reader = pieceReader(closed => `${closed('"([^"]*)', '"')}|(x)`);
  assert.deepEqual(Array.from(reader.all('"a" x "b x'), ([all]) => all), ['"a"', 'x', 'x']);
  assert.equal(reader.replace('"a" x "b x', (all, quoted) => (quoted === undefined ? 'X' : `<${quoted}>`)), '<a> X "b X');
});

// Each of these needed time that grew with the square of the length in version 1.2.0.
for (const [name, work, unit] of [
  ['the weight of a selector', specificity, '[id='],
  ['the names in a drawing', idsOf, '<a'],
  ['JSON with comments', text => { try { formatJSONC(text); } catch { /* It is no JSON. */ } }, '\\"'],
  ['a line of a unit file', text => systemdEnvironment(`A=${text}`), '"\\'],
  ['the text of a subtitle', cueLines, '{\\a'],
  ['the format of a cell', text => shownNumber(1234.5, text), '['],
]) test(`a long text without an end takes no longer than its length: ${name}`, () => assertEven(count => unit.repeat(count), work, 1000, name));

test('the recipe scaler leaves out lines that nobody writes', async () => {
  const { fields, run } = tools['recipe-scaler'], scale = recipe => run({ ...Object.fromEntries(fields.map(({ id, value }) => [id, value ?? ''])), recipe, factor: 2 }, {});
  const start = processorTime();
  await scale('9,000x'.repeat(300));
  await scale('9,000x'.repeat(24));
  assert.ok(processorTime() - start < 1000);
  const long = await scale(`2 eggs\n1 cup ${'a'.repeat(2000)}\n3 eggs`);
  assert.match(long.text, /^4 eggs\n1 cup a+\n6 eggs$/);
  assert.match(JSON.stringify(long), /a line can have at most 2,000 characters and 30 spaces in a row/);
});

test('a holiday that is too long for a date is named', () => {
  const start = processorTime();
  assert.throws(() => readHolidays('a '.repeat(20000)), /is not a date/);
  assert.throws(() => readHolidays('2026-12-25 ' + 'a '.repeat(20000)), /a name beside a date can have at most 1,000 characters/);
  assert.ok(processorTime() - start < 400);
});
