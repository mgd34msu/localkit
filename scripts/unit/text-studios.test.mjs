import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { marked } from 'marked';
import { findHashtags, findXLinks, linePieces, splitThread, xLength } from '../../src/shared/social-text.js';
import { createHistory } from '../../src/shared/studio.js';
import { markLines, markText } from '../../src/shared/text-editing.js';
import { tools } from '../../src/tools/social.js';
import { processorTime } from './processor-time.mjs';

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
  // Behind all marks of the line.
  assert.equal(bold('[> > reply\n> > more\n>\n> me]'), '> > **[reply**\n> > **more**\n>\n> **me]**');
  assert.equal(bold('[> # head]'), '> # **[head]**');
  assert.equal(bold('[- # a]'), '- # **[a]**');
  assert.equal(bold('[- - a]'), '- - **[a]**');
  assert.equal(bold('[- > 1. [ ] a]'.replace('[ ]', '\u0000')).replace('\u0000', '[ ]'), '- > 1. **[[ ] a]**');
  assert.equal(bold('[]'), '**[sample]**');
  assert.equal(bold('a[ ]b'), 'a **[sample]**b');
  assert.equal(bold('x [- y]'), 'x **[- y]**');
});

test('Code, tables and the like keep their text when the lines around them become a list or bold', () => {
  const code = text => [...marked(text).matchAll(/<pre><code[^>]*>([^]*?)<\/code>/g)].map(match => match[1].trimEnd());
  assert.equal(lines('- a\n  ```py\n  # note\n  - z\n\n  if x:\n      y\n  ```\n- b', 'ol'), '1. a\n   ```py\n   # note\n   - z\n\n   if x:\n       y\n   ```\n2. b');
  assert.equal(lines('- a\n\n      code\n        more\n- b', 'ol'), '1. a\n\n       code\n         more\n2. b');
  for (const text of ['1. a\n   ```sh\n   # note\n   ls\n   ```\n2. b', '- a\n\n      code\n- b', 'text\n\n    - code\n\n```\n# x\n  - y\n```', '> - a\n>   ```\n>   # x\n>       y\n>   ```', '- ```\n  # x\n  ```'])
    for (const kind of ['ul', 'ol', 'task', 'quote']) if (kind === 'quote' || !text.includes('    - code')) assert.deepEqual(code(lines(text, kind)), code(text), kind + ' ' + text);
  assert.equal(lines('text\n\n```\n# x\n```\n\n| a | b |\n|---|---|', 'ul'), '- text\n\n- ```\n  # x\n  ```\n\n- | a | b |\n  |---|---|');
  assert.equal(lines('Title\n===\ntext', 'ul'), '- Title\n  ===\n- text');
  assert.equal(lines('Title\n===\n---\n```\n- x\n```', 'h2'), '## Title\n---\n```\n- x\n```');
  assert.equal(lines('---\ntitle: A\n---\n\ntext', 'ul'), '---\ntitle: A\n---\n\n- text');
  assert.equal(markLines('```\n# x\n```', 5, 5, 'ul'), null);
  // Bold
  assert.equal(bold('[intro\n\n```js\nlet a;\n\nlet b;\n```\n\nend]'), '**[intro**\n\n```js\nlet a;\n\nlet b;\n```\n\n**end]**');
  assert.equal(bold('[a\n\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n    code\n\n<div>\nx\n</div>\n\nend]'), '**[a**\n\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n    code\n\n<div>\nx\n</div>\n\n**end]**');
  assert.equal(bold('[Steps\n=====\n\ntext]'), '**[Steps**\n=====\n\n**text]**');
  assert.equal(bold('[---\ntitle: A\n---\n\ntext]'), '---\ntitle: A\n---\n\n**[text]**');
  assert.equal(bold('[> > reply\n> > more\n>\n> me]'), '> > **[reply**\n> > **more**\n>\n> **me]**');
  assert.equal(bold('| a | b |\n|---|---|\n| [one] two | 2 |'), '| a | b |\n|---|---|\n| **[one]** two | 2 |');
  const link = '[x]: http://a.b\n\ntext [x]';
  assert.equal(markText(link, 0, link.length, '**', '').insert, '[x]: http://a.b\n\n**text [x]**');
  assert.equal(markText('```\nx y\n```', 4, 5, '**', ''), null);
});

test('Points of a list in a quote, and points below the chosen one, stay where they belong', () => {
  assert.equal(lines('> - a\n>   - b\n> - c', 'ol'), '1. a\n   1. b\n2. c');
  assert.equal(lines('> a\n>\n> b', 'ul'), '- a\n\n- b');
  const at = (text, place, kind) => { const { from, to, insert, end } = markLines(text, place, place, kind); return [text.slice(0, from) + insert + text.slice(to), insert.slice(0, end - from)]; };
  assert.deepEqual(at('- a\n  - b\n\n    more\n- c', 0, 'ol'), ['1. a\n   - b\n\n     more\n- c', '1. a']);
  assert.deepEqual(at('- a\n  - b\n- c', 0, 'quote'), ['> - a\n>   - b\n- c', '> - a']);
  assert.deepEqual(at('> - a\n>   - b\n>\n> c', 3, 'ol'), ['1. a\n   - b\n>\n> c', '1. a']);
  assert.deepEqual(at('> - a\n  - b', 3, 'ol'), ['1. a\n  - b', '1. a']);
  assert.deepEqual(at('- a\n  - b\n- c', 0, 'ol'), ['1. a\n   - b\n- c', '1. a']);
  assert.equal(html(at('- a\n  - b\n- c', 0, 'ol')[0]), '<ol><li>a<ul><li>b</li></ul></li></ol><ul><li>c</li></ul>');
  // As many spaces as before where that is enough, and no more than Markdown allows.
  assert.equal(lines('- a\n    - b\n        - c', 'ol'), '1. a\n    1. b\n        1. c');
  assert.equal(lines('1000. a\n      - b', 'ul'), '- a\n     - b');
  assert.equal(html(lines('1000. a\n      - b', 'ul')), '<ul><li>a<ul><li>b</li></ul></li></ul>');
  assert.equal(lines('- - a\n  - b\n- c\n  > q', 'ol'), '1. 1. a\n   2. b\n2. c\n   > q');
});

test('A second pair of marks does not cross the first, and code stands within the others', () => {
  const twice = (text, first, second) => {
    const { from, to, insert, start, end } = markText(text, 0, text.length, first, ''), marks = text.slice(0, from) + insert + text.slice(to), change = markText(marks, start, end, second, '');
    return marks.slice(0, change.from) + change.insert + marks.slice(change.to);
  };
  assert.equal(twice('one\n\ntwo\n\nsix', '**', '~~'), '~~**one**~~\n\n~~**two**~~\n\n~~**six**~~');
  assert.equal(twice('- one\n- two', '~~', '**'), '- **~~one~~**\n- **~~two~~**');
  assert.equal(twice('one\n\ntwo\n\nsix', '**', '`'), '**`one`**\n\n**`two`**\n\n**`six`**');
  assert.equal(twice('one\n\ntwo', '`', '**'), '**`one`**\n\n**`two`**');
  assert.equal(twice('one\n\ntwo', '**', '*'), '***one***\n\n***two***');
  assert.equal(twice('one', '`', '**'), '**`one`**');
  assert.equal(twice('one', '**', '~~'), '**~~one~~**');
});

test('Long lines and deep lists are read without a long wait', () => {
  const texts = ['* '.repeat(20000) + 'x', 'x' + '*'.repeat(3e5) + 'x', 'a\n---' + ' '.repeat(1e5) + 'x|', '<a ' + 'b '.repeat(1e5) + '!', '- a\n  - b\n'.repeat(20000)];
  for (const text of texts) {
    const start = processorTime();
    markText(text, 0, text.length, '**', '');
    markLines(text, 0, text.length, 'ol');
    const time = processorTime() - start;
    assert.ok(time < 2500, `${Math.round(time)} ms: ${text.slice(0, 10)}`);
  }
});

test('Hashtag Analytics hands on no sentence as its text', async () => {
  const { text, note, stats, table } = await tools['hashtag-analytics'].run({ input: 'nothing here' });
  assert.deepEqual([text, note, stats, table], ['', 'No hashtags were found.', { Hashtags: 0, Unique: 0 }, undefined]);
  assert.equal((await tools['hashtag-analytics'].run({ input: '#a #b #A' })).text, '#a #b');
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

test('A refused value goes out of every undo step, and the other changes stay steps of their own', () => {
  let state = { logo: 'good', title: 'a' };
  const history = createHistory({ capture: () => ({ ...state }), restore: next => { state = { ...next }; } });
  const set = (change, label) => { Object.assign(state, change); history.commit(label); };
  const drop = () => history.revise(step => step.logo === 'bad' ? { ...step, logo: 'good' } : step);
  history.reset();
  set({ title: 'b' }, 'Title');
  set({ logo: 'bad' }, 'Logo');
  set({ title: 'c' }, 'Title again');
  state.logo = 'good';
  drop();
  assert.deepEqual([history.steps, history.index, history.states], [['Open', 'Title', 'Title again'], 2, [{ logo: 'good', title: 'a' }, { logo: 'good', title: 'b' }, { logo: 'good', title: 'c' }]]);
  history.undo();
  assert.deepEqual(state, { logo: 'good', title: 'b' });
  // Undone already: Redo has nothing of it either.
  set({ logo: 'bad' }, 'Logo');
  history.undo();
  drop();
  assert.deepEqual([history.canRedo, history.steps, state], [false, ['Open', 'Title'], { logo: 'good', title: 'b' }]);
  // Alone it leaves no step.
  history.reset();
  set({ logo: 'bad' }, 'Logo');
  drop();
  assert.deepEqual([history.canUndo, history.state], [false, { logo: 'good', title: 'b' }]);
});

test('The last word of a Chinese text is a place to break also in Firefox, which calls it no word', () => {
  const own = Intl.Segmenter, text = '我们今天去公园散步。「天气」很好', expected = linePieces(text);
  Intl.Segmenter = class { constructor(...options) { this.by = new own(...options); } segment(part) { const all = [...this.by.segment(part)]; return all.map((found, i) => ({ ...found, isWordLike: found.isWordLike && Boolean(all[i + 1]?.isWordLike) })); } };
  try { assert.deepEqual(linePieces(text), expected); } finally { Intl.Segmenter = own; }
  assert.ok(expected.includes('散步。'), expected.join('|'));
});

test('Every tab says whether it is chosen with aria-selected, and none says aria-pressed, which only buttons have', () => {
  const source = new URL('../../src/', import.meta.url), wrong = [], names = new Set();
  const files = readdirSync(source, { recursive: true }).filter(name => name.endsWith('.js')).map(name => [name, readFileSync(new URL(name, source), 'utf8')]);
  for (const [name, code] of files) for (const [tag] of code.matchAll(/<[a-z]+\b[^<]*\brole="tab"[^<]*/g)) {
    names.add(tag.match(/\bdata-[\w-]+/)[0]);
    if (!tag.includes('aria-selected=') || tag.includes('aria-pressed')) wrong.push(`${name}: ${tag}`);
  }
  assert.ok(names.has('data-create-tab'));
  for (const [name, code] of files) for (const line of code.split('\n')) if (line.includes("'aria-pressed'") && [...names].some(tab => line.includes(`[${tab}]`))) wrong.push(`${name}: ${line.trim()}`);
  assert.deepEqual(wrong, []);
});
