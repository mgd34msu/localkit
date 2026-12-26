// Marks beside brackets for the canvas of Safari, which places a bracket without looking for its partner.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import bidiFactory from 'bidi-js';
import { withBracketMarks } from '../../src/shared/canvas-brackets.js';

const bidi = bidiFactory(), MARK = /[\u200e\u200f]/, side = (right) => (right ? 'rtl' : 'ltr');
// The levels say where each sign goes. An exclamation mark is as neutral as a bracket, but has no partner, so it is placed as Safari does it.
const levels = (text, right) => [...bidi.getEmbeddingLevels(text, side(right)).levels];
const inSafari = (text, right) => { const all = levels(text.replace(/[()[\]{}]/g, '!'), right); return all.filter((_, i) => !MARK.test(text[i])); };
const order = (text, right, found) => { // from left to right
  const places = [...text].map((_, i) => i);
  for (let level = Math.max(...found); level > 0; level--) for (let i = 0; i < places.length; i++) {
    let end = i;
    while (found[places[end]] >= level) end++;
    if (end > i) { places.splice(i, end - i, ...places.slice(i, end).reverse()); i = end; }
  }
  return places.map((i) => (found[i] % 2 ? { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{' }[text[i]] : 0) || text[i]).join('');
};

test('without marks brackets would stand at the wrong end, with them they stand where they belong', () => {
  const text = 'אב (cd) 12';
  assert.equal(order(text, true, inSafari(text, true)), 'cd) 12) בא');
  assert.equal(order(text, true, inSafari(withBracketMarks(text, true), true)), '12 (cd) בא');
});

test('every line looks as the rules of Unicode say', () => {
  let state = 7;
  const next = (most) => { state = (state * 1103515245 + 12345) % 2 ** 31; return (state >> 8) % most; };
  const parts = ['a', 'bc', 'א', 'בג', 'ع', 'لم', '1', '23', '٤', ' ', ' ', '(', ')', '(', ')', '[', ']', '{', '}', '!', ',', '.', '-', '$', '%'];
  let changed = 0;
  for (let round = 0; round < 60000; round++) {
    const text = Array.from({ length: 2 + next(11) }, () => parts[next(parts.length)]).join(''), right = Boolean(next(2)), marked = withBracketMarks(text, right);
    assert.equal(marked.replace(/[\u200e\u200f]/g, ''), text);
    const wanted = levels(text, right);
    assert.equal(order(text, right, inSafari(marked, right)), order(text, right, wanted), JSON.stringify([text, side(right), marked]));
    if (order(text, right, inSafari(text, right)) !== order(text, right, wanted)) changed++;
  }
  assert.ok(changed > 1000, `${changed} lines need the marks`);
});

test('other lines stay as they are', () => {
  for (const text of ['', 'plain (text) 12', 'שלום עולם 12', '(12) [3]', '新しい (店)', 'שלום :)']) assert.equal(withBracketMarks(text, false), text);
});
