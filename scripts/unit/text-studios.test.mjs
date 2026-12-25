import test from 'node:test';
import assert from 'node:assert/strict';
import { marked } from 'marked';
import { findHashtags, findXLinks, splitThread, xLength } from '../../src/shared/social-text.js';
import { markLines, markText } from '../../src/shared/text-editing.js';

const lines = (text, kind) => markLines(text, 0, text.length, kind).insert;
const html = text => marked(text).replace(/\n/g, '');
// "[" and "]" mark the selection, before and after.
const bold = (text, sign = '**') => {
  const start = text.indexOf('['), plain = text.replace('[', ''), end = plain.indexOf(']'), whole = plain.replace(']', '');
  const change = markText(whole, start, end, sign, 'sample'), after = whole.slice(0, change.from) + change.insert + whole.slice(change.to);
  return after.slice(0, change.start) + '[' + after.slice(change.start, change.end) + ']' + after.slice(change.end);
};

test('Text Studio exchanges the marks of lines and keeps nested points nested', () => {
  assert.equal(lines('1. a\n2. b\n- c\n  - d', 'ul'), '- a\n- b\n- c\n  - d');
  assert.equal(lines('- a\n  - b\n- c', 'ol'), '1. a\n   1. b\n2. c');
  assert.equal(html(lines('- a\n  - b\n- c', 'ol')), '<ol><li>a<ol><li>b</li></ol></li><li>c</li></ol>');
  assert.equal(lines('- a\n  - b\n    - x\n    - y\n  - c\n- d', 'ol'), '1. a\n   1. b\n      1. x\n      2. y\n   2. c\n2. d');
  assert.equal(lines('- a\n\t- b', 'ol'), '1. a\n\t1. b');
  assert.equal(lines('1) a\n* b\n+ c', 'task'), '- [ ] a\n- [ ] b\n- [ ] c');
  assert.equal(lines('- [x] done\n- open', 'task'), '- [x] done\n- [ ] open');
  assert.equal(lines('- [x] done\n- [ ] open', 'ul'), '- done\n- open');
  assert.equal(lines('1. a\n  - b\n# c\n> d', 'h1'), '# a\n# b\n# c\n# d');
  assert.equal(lines('# 1. Aims', 'h2'), '## 1. Aims');
  assert.equal(lines('# 1. Aims\n> - b', 'ul'), '- Aims\n- b');
});

test('Text Studio leaves blank lines and the further lines of a point without a mark', () => {
  assert.equal(lines('- a\n  more\n\n- b', 'ol'), '1. a\n   more\n\n2. b');
  assert.equal(lines('a\n\nb', 'ul'), '- a\n\n- b');
  assert.equal(lines('', 'ul'), '- ');
  assert.equal(lines('', 'task'), '- [ ] ');
  assert.equal(lines('a\u2028b', 'ul'), '- a\u2028b');
  assert.equal(lines('**a**\n-5\n2.5', 'ul'), '- **a**\n- -5\n- 2.5');
});

test('A quote in Text Studio holds a list with its marks', () => {
  assert.equal(lines('1. a\n   - b\n\n> c', 'quote'), '> 1. a\n>    - b\n>\n> c');
  assert.equal(html(lines('- a\n  - b', 'quote')), '<blockquote><ul><li>a<ul><li>b</li></ul></li></ul></blockquote>');
  assert.equal(lines('# a', 'quote'), '> a');
});

test('Bold and its kind stand directly at the text and within one paragraph', () => {
  assert.equal(bold('This [word ]is bold'), 'This **[word]** is bold');
  assert.equal(bold('a[ b\t]c', '~~'), 'a ~~[b]~~\tc');
  assert.equal(bold('[para one\n\npara two]', '*'), '*[para one*\n\n*para two]*');
  assert.equal(bold('[one \ntwo\n   \nthree\n]end'), '**[one \ntwo**\n   \n**three]**\nend');
  assert.equal(html(markText('# head\ntext\n- a\n  more\n> q', 0, 27, '**', '').insert), '<h1><strong>head</strong></h1><p><strong>text</strong></p><ul><li><strong>amore</strong></li></ul><blockquote><p><strong>q</strong></p></blockquote>');
  assert.equal(bold('# [head\ntext]'), '# **[head**\n**text]**');
  assert.equal(bold('-[ one]'), '- **[one]**');
  assert.equal(bold('[]'), '**[sample]**');
  assert.equal(bold('a[ ]b'), 'a **[sample]**b');
  assert.equal(bold('x [- y]'), 'x **[- y]**');
});

test('X counts links as they stand in the post, also with backslashes in them and stars behind them', () => {
  const cases = [
    ['https://a.com/x* and **https://b.com/x** #tag', ['https://a.com/x', 'https://b.com/x'], 61],
    ['{"n":"https://api.example.com/items?page=2\\u0026limit=50"} #tag', ['https://api.example.com/items?page=2'], 50],
    ['https:\\/\\/a.com\\/x #tag', [], 23],
    ['https:\\/\\/a.com\\/a\\/b\\/c.d.com', [], 30],
    ['https://a.com/\\u00fcber and more', ['https://a.com/'], 41],
    ['[t](https://c.net)\\/ and (**https://d.net)**', ['https://c.net', 'https://d.net'], 64],
    ['https:\\/\\/a.com\\/x http://b.org/y', ['http://b.org/y'], 42],
    ['https://*.a.com/*', ['https://*.a.com/'], 24],
    ['(see https://a.com/x_(y)), then https://b.com/z…', ['https://a.com/x_(y)', 'https://b.com/z'], 61],
  ];
  for (const [text, links, length] of cases) {
    const found = findXLinks(text);
    assert.deepEqual(found.map(link => link.text), links, text);
    for (const link of found) assert.equal(text.slice(link.index, link.index + link.text.length), link.text);
    assert.equal(xLength(text), length, text);
    for (const tag of findHashtags(text)) assert.equal(text.slice(tag.index, tag.index + tag.length), '#tag');
    assert.deepEqual(splitThread(text, 280, { numbered: false }), [text]);
  }
});
