// Sorted columns that mix sizes, and searches with a pasted text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sortedIndexes } from '../../src/shared/tables.js';
import { createToolSearch } from '../../src/shared/search.js';
import { processorTime } from './processor-time.mjs';

const sorted = (...cells) => sortedIndexes(cells).map((at) => cells[at]).join(' ');

test('sizes in the short and the long form stand in one order', () => {
  assert.equal(sorted('900K', '1.5G', '20 MB', '3 KB', '700 B'), '700 B 3 KB 900K 20 MB 1.5G');
  assert.equal(sorted('5M', '3 MiB', '2 KiB', '0'), '0 2 KiB 3 MiB 5M');
  assert.equal(sorted('1.2M', '900K', '700B', '0B'), '0B 700B 900K 1.2M', 'as ls -lh prints them on a Mac');
  assert.equal(sorted('900K', '1.5M', '512'), '512 900K 1.5M');
  assert.equal(sorted('5 KB', '3K', '2 kWh'), '2 kWh 3K 5 KB', 'other units stay text');
});

test('counts with K, M and B for billions are sorted by value', () => {
  assert.equal(sorted('1.2M', '900K', '15', '3B'), '15 900K 1.2M 3B');
  assert.equal(sorted('2T', '1.3B', '900M'), '900M 1.3B 2T');
});

const NAMES = ['Merge PDF', 'Split PDF', 'Image Compressor', 'Image Resizer', 'Word Counter', 'Text Cleaner', 'JSON Formatter', 'JSON to YAML'];
const tools = Array.from({ length: 900 }, (_, at) => ({
  id: `tool-${at}`, name: at < NAMES.length ? NAMES[at] : `Helper ${at}`, group: 'text', fields: [],
  description: Array.from({ length: 6 }, (_, word) => `thing${(at * 6 + word).toString(26).replace(/\d/g, (digit) => 'qrstuvwxyz'[digit])}`).join(' '),
}));
const find = createToolSearch(tools);
const names = (query) => find(query).map((tool) => tool.name);

test('a pasted text is answered at once', () => {
  const letter = 'hiermit widerrufe ich den von mir abgeschlossenen Vertrag über den Kauf der folgenden Waren ';
  for (const [what, text] of [['a letter', letter.repeat(80)], ['JSON', JSON.stringify(Array.from({ length: 3000 }, (_, id) => ({ id, pdf: 'merge' + id })))], ['words of tools', 'image pdf word text '.repeat(500)]]) {
    const start = processorTime();
    assert.deepEqual(names(text), [], what);
    const time = processorTime() - start;
    assert.ok(time < 1500, `${what} took ${Math.round(time)} ms`);
  }
});

test('a search that is known to mean several tools counts all of its words', () => {
  const items = ['Spacing Calculator', 'Grid Column Calculator'].map((name) => ({ id: name === 'Spacing Calculator' ? 'spacing-calculator' : 'grid-calculator', name, group: 'design', fields: [], description: 'Works out sizes.' }));
  const search = createToolSearch(items);
  for (const query of ['8px grid', 'convert 8px grid']) assert.deepEqual(search(query).map((tool) => tool.name), ['Grid Column Calculator', 'Spacing Calculator'], query);
});

test('typing mistakes, joined words and repeated words still find the tool', () => {
  for (const [query, wanted] of Object.entries({ 'imge compresor': 'Image Compressor', 'json/yaml': 'JSON to YAML', 'word word counter': 'Word Counter', 'merge pdf': 'Merge PDF' })) assert.equal(names(query)[0], wanted, query);
  assert.deepEqual(names('merge xyzzyx'), []);
});
