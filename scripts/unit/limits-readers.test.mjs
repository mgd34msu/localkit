// The words in which a screen reader hears a result.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resultInWords } from '../../src/shared/spoken.js';

const size = (bytes) => `${bytes} bytes`;
const words = (value, options) => resultInWords(value, { size, ...options });
const file = (name, length) => ({ name, blob: { size: length } });

test('a short text and figures are said as they are', () => {
  assert.equal(words('alpha beta'), 'Result: alpha beta.');
  assert.equal(words(42), 'Result: 42.');
  assert.equal(words('Is it so?'), 'Result: Is it so?');
  assert.equal(words({ stats: { Words: 3, Characters: '1,204' } }), 'Result: Words 3, Characters 1,204.');
  assert.equal(words({ stats: { Days: 1 }, text: 'one\ntwo\nthree' }), 'Result: Days 1. one\ntwo\nthree.');
});
test('of anything long only the amount is said', () => {
  assert.equal(words('a\nb\nc\nd'), 'Result: Text with 4 lines.');
  assert.equal(words('a\nb\nc\nd\n'), 'Result: Text with 4 lines.', 'the end of the last line begins no other');
  assert.equal(words('x'.repeat(201)), 'Result: Text with 1 line.');
  assert.equal(words('x\n'.repeat(1234)), 'Result: Text with 1,234 lines.');
  assert.equal(words({ table: { headers: ['a', 'b'], rows: [[1, 2]] } }), 'Result: Table with 1 row and 2 columns.');
  assert.equal(words({ files: [file('a.png', 12)] }), 'Result: File a.png, 12 bytes.');
  assert.equal(words({ files: [file('a.png', 12), file('b.png', 13)] }), 'Result: 2 files.');
  assert.equal(words({ diff: [{ value: 'a' }, { value: 'b', added: true }, { value: 'c', removed: true }] }), 'Result: 2 changes.');
  const many = words({ stats: Object.fromEntries(Array.from({ length: 80 }, (_, i) => ['Figure ' + i, i])) });
  assert.ok(many.length < 220 && many.endsWith('…'), many);
});
test('what cannot be read out is named', () => {
  for (const [value, name] of [[{ canvas: {} }, 'A picture'], [{ chart: {} }, 'A chart'], [{ html: '<p>a</p>' }, 'A preview'], [{ preview: 'a' }, 'A preview'], [{ swatches: ['#fff', '#000'] }, '2 colors'], [{ tree: {} }, 'A tree'], [{}, 'No output'], [null, 'No output'], ['', 'The text is empty'], ['\n', 'The text is empty']]) assert.equal(words(value), `Result: ${name}.`);
  assert.equal(words({ canvas: {}, files: [file('a.png', 12)] }), 'Result: File a.png, 12 bytes.');
});
test('notes and what was left out are said after the result', () => {
  assert.equal(words({ text: 'a', note: 'One line was empty.' }), 'Result: a. One line was empty.');
  assert.equal(words({ text: 'a', skipped: ['x', { input: 'y', reason: 'no number' }] }), 'Result: a. 2 entries could not be read.');
});
test('secrets are not said', () => {
  assert.equal(words('hunter2', { hidden: true }), 'Result: Text with 1 line.');
  assert.equal(words({ stats: { PIN: 1234 }, text: 'abc' }, { hidden: true }), 'Result: 1 value. Text with 1 line.');
  assert.equal(words({ stats: { PIN: 1234, PUK: 5678 } }, { hidden: true }), 'Result: 2 values.');
});
