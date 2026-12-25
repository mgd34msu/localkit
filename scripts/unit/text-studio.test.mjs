import test from 'node:test';
import assert from 'node:assert/strict';
import { marked } from 'marked';
import { decodeText, encodeText, windows1252Char } from '../../src/shared/decode.js';
import { applyEdit, continueList, createLineIndex, createTextHistory, findMatches, indentLines, outdentLines, selectedLines, textEdit } from '../../src/shared/text-editing.js';
import { createTextCounter, outline } from '../../src/shared/text-statistics.js';
import { countWords, sentences, words } from '../../src/shared/words.js';

let seed = 7;
const random = most => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % most; };
const pick = list => list[random(list.length)];
// "|" marks the cursor, "[" and "]" a selection.
const place = text => {
  const start = text.search(/[|[]/), plain = text.replace(/[|[]/, ''), end = text.includes('[') ? plain.indexOf(']') : start;
  return [plain.replace(']', ''), start, end];
};
const after = (text, command) => {
  if (!command) return null;
  const result = text.slice(0, command.from) + command.insert + text.slice(command.to);
  return command.start === command.end ? `${result.slice(0, command.start)}|${result.slice(command.start)}`
    : `${result.slice(0, command.start)}[${result.slice(command.start, command.end)}]${result.slice(command.end)}`;
};
const run = (command, marked, ...rest) => { const [text, start, end] = place(marked); return after(text, command(text, start, end, ...rest)); };

test('LK-087 a change of a text is found where it was made', () => {
  assert.deepEqual(textEdit('aa', 'aaa', 1), { at: 0, removed: '', inserted: 'a' });
  assert.deepEqual(textEdit('hello', 'help', 4), { at: 3, removed: 'lo', inserted: 'p' });
  assert.equal(textEdit('same', 'same'), null);
  for (let i = 0; i < 3000; i++) {
    const text = Array.from({ length: random(40) }, () => pick(['a', 'b', '\n', '😀', '😁', 'é'])).join('');
    const from = random(text.length + 1), to = Math.min(text.length, from + random(5)), insert = pick(['', 'a', 'b', '😀', 'ab\nb']);
    const next = text.slice(0, from) + insert + text.slice(to), edit = textEdit(text, next, pick([from + insert.length, undefined, 0]));
    if (!edit) { assert.equal(text, next); continue; }
    assert.equal(applyEdit(text, edit), next);
    assert.equal(applyEdit(next, edit, true), text);
  }
});

test('LK-087 typing is undone in small steps', () => {
  const history = createTextHistory();
  let text = '', now = 0;
  const type = (next, wait = 50, caret) => { history.type(textEdit(text, next, caret), now += wait); text = next; };
  const undo = () => { const step = history.undo(); if (!step) return null; text = applyEdit(text, step, true); return text; };
  const redo = () => { const step = history.redo(); if (!step) return null; text = applyEdit(text, step); return text; };
  for (const char of 'one two\nthree') type(text + char);
  type(text + 'x', 3000);
  type(text.slice(0, -1));
  type(text.slice(0, -1));
  assert.deepEqual([undo(), undo(), undo(), undo(), undo(), undo()], ['one two\nthreex', 'one two\nthree', 'one two\n', 'one ', '', null]);
  assert.deepEqual([redo(), redo(), redo(), redo(), redo(), redo()], ['one ', 'one two\n', 'one two\nthree', 'one two\nthreex', 'one two\nthre', null]);
});

test('LK-087 text that an undo and new typing cut off can be brought back', () => {
  const history = createTextHistory();
  let text = '';
  const set = next => { history.add(textEdit(text, next)); text = next; };
  const undo = () => { const step = history.undo(); if (step) text = applyEdit(text, step, true); return step; };
  const seen = new Set();
  assert.equal(history.bringBack(), null);
  for (let i = 0; i < 400; i++) {
    if (random(3)) { set(text + pick(['x', 'y', 'z']) + i); seen.add(text); } else for (let n = random(4); n--;) undo();
  }
  // Every text that was ever there is on the way to one of the ends.
  const reached = new Set();
  const walkBack = () => { reached.add(text); while (undo()) reached.add(text); };
  const ends = 500;
  for (let i = 0; i < ends; i++) {
    const way = history.bringBack();
    for (const step of way.back) text = applyEdit(text, step, true);
    for (const step of way.forth) text = applyEdit(text, step);
    walkBack();
    for (let step; (step = history.redo());) text = applyEdit(text, step);
  }
  assert.deepEqual([...seen].filter(item => !reached.has(item)), []);
});

test('the history drops its oldest steps when it holds too much', () => {
  const history = createTextHistory({ most: 5000 });
  for (let i = 0; i < 50; i++) history.add({ at: 0, removed: '', inserted: 'x'.repeat(400) });
  assert.ok(history.size <= 5000, String(history.size));
  let steps = 0;
  while (history.undo()) steps++;
  assert.ok(steps >= 9 && steps <= 10, String(steps));
});

test('LK-409 the places of lines stay right after changes', () => {
  const lines = createLineIndex();
  let text = '';
  for (let i = 0; i < 1500; i++) {
    const from = random(text.length + 1), to = Math.min(text.length, from + random(12)), insert = pick(['', 'a', '\n', 'word\n\nmore', 'x\ny\nz\n']);
    lines.replace({ at: from, removed: text.slice(from, to), inserted: insert });
    text = text.slice(0, from) + insert + text.slice(to);
    const list = text.split('\n');
    assert.equal(lines.count, list.length);
    const line = random(list.length);
    assert.equal(text.slice(lines.start(line), lines.end(line)), list[line]);
    const at = random(text.length + 1);
    assert.equal(lines.lineAt(at), text.slice(0, at).split('\n').length - 1);
  }
});

test('LK-012 Tab indents the selected lines and Shift+Tab takes the indent back', () => {
  assert.equal(run(indentLines, '[alpha\nbeta\ngamma]', 4), '[    alpha\n    beta\n    gamma]');
  assert.equal(run(indentLines, 'al[pha\n\nbe]ta', 2), '  al[pha\n\n  be]ta');
  assert.equal(run(indentLines, '[alpha\n]beta', 4), '[    alpha\n]beta');
  assert.equal(run(indentLines, 'al|pha', 4), 'al    |pha');
  assert.equal(run(outdentLines, '    al|pha', 4), 'al|pha');
  assert.equal(run(outdentLines, '  |  alpha', 4), '|alpha');
  assert.equal(run(outdentLines, '[    alpha\n  beta\n\tgamma\ndelta]', 4), '[alpha\nbeta\ngamma\ndelta]');
  assert.equal(run(outdentLines, 'x\n      [alpha\n]    beta', 4), 'x\n  [alpha\n]    beta');
  assert.equal(run(outdentLines, '|alpha', 4), '|alpha');
  assert.deepEqual(selectedLines('\nabc', 0, 0), { from: 0, to: 0 });
});

test('LK-810 Enter continues a list and ends it at an empty item', () => {
  for (const [before, expected] of [
    ['- milk|', '- milk\n- |'], ['- [x] milk|', '- [x] milk\n- [ ] |'], ['9. milk|', '9. milk\n10. |'], ['  2) milk|', '  2) milk\n  3) |'], ['- mi|lk', '- mi\n- |lk'],
    ['- milk\n- |', '- milk\n|'], ['- [ ] milk\n- [ ] |', '- [ ] milk\n|'], ['  - [x] a\n  - [ ] |', '  - [x] a\n  |'], ['1. a\n2. |', '1. a\n|'],
    ['- |milk', '- \n- |milk'], ['plain|', null], ['|- milk', null], ['\n|', null], ['-|', null],
  ]) { const text = before.replace('|', ''), caret = before.indexOf('|'); assert.equal(after(text, continueList(text, caret)), expected, before); }
});

const replaced = (text, wanted, fresh, options) => findMatches(text, wanted, options).reduceRight((result, { start, end }) => result.slice(0, start) + fresh + result.slice(end), text);
test('LK-413 a search finds the right place behind letters that change their length', () => {
  assert.equal(replaced('İstanbul foo bar foo', 'foo', 'XYZ'), 'İstanbul XYZ bar XYZ');
  assert.equal(replaced('İzmir ve İstanbul: elma armut Elma', 'elma', 'KIRAZ'), 'İzmir ve İstanbul: KIRAZ armut KIRAZ');
  assert.equal(replaced('Élan ÉLAN élan', 'élan', 'x'), 'x x x');
  assert.equal(replaced('Élan ÉLAN élan', 'élan', 'x', { caseSensitive: true }), 'Élan ÉLAN x');
  assert.equal(replaced('a.b a+b (a) \\a $1 a-b [x]/y', 'a.b', 'x'), 'x a+b (a) \\a $1 a-b [x]/y');
  for (const sign of '\\^$.*+?()[]{}|/-#&~,\'" \t') assert.equal(findMatches(`x${sign}y`, sign).length, 1, sign);
  assert.equal(findMatches('😀😀 a', '😀').length, 2);
});

test('LK-414 whole words are found in every script', () => {
  const word = { word: true };
  assert.equal(replaced('дом домашний дома', 'дом', 'X', word), 'X домашний дома');
  assert.equal(replaced('кот который котик', 'кот', 'X', word), 'X который котик');
  assert.equal(replaced('caf café cafe\u0301 caf_ caf1 caf', 'caf', 'X', word), 'X café cafe\u0301 caf_ caf1 X');
  assert.equal(replaced('cat catalog concat', 'cat', 'X', word), 'X catalog concat');
  assert.equal(replaced('𝒳a a 😀a', 'a', 'X', word), '𝒳a X 😀X');
  assert.equal(replaced('😀b😀 😀', '😀', 'X', word), 'XbX X');
  // Words that stand next to each other without spaces
  assert.equal(replaced('私は学生です。大学生もいます。', '学生', 'X', word), '私はXです。大学生もいます。');
});

const count = text => { const parts = createTextCounter()(text); for (;;) { const { done, value } = parts.next(); if (done) return value; } };
test('a long run of characters without a space is one word', () => {
  for (const [text, words] of [['x'.repeat(30000), 1], ['One ' + 'x'.repeat(150000) + ' two.\nThree', 4], ['这是一个很长的字幕'.repeat(4000), countWords('这是一个很长的字幕'.repeat(4000))]]) assert.equal(count(text).words, words);
  // An endless one is still cut into parts, so that the page can respond, and counted as one word.
  assert.deepEqual([count('x'.repeat(500000)).characters, count('😀'.repeat(200000)).characters], [500000, 200000]);
  const { words, unique, letters, sentences } = count(`Go. ${'deadbeef'.repeat(60000)} End. ${'deadbeef'.repeat(60000)} go`);
  assert.deepEqual([words, unique, letters, sentences], [5, 3, 960007, 3]);
});
test('LK-808 statistics count characters, words and sentences in any script', () => {
  const numbers = text => { const { characters, words, sentences, paragraphs, lines } = count(text); return [characters, words, sentences, paragraphs, lines]; };
  assert.deepEqual(numbers(''), [0, 0, 0, 0, 0]);
  assert.deepEqual(numbers('One two. Three four!\n\nFive six\n'), [31, 6, 3, 2, 4]);
  assert.deepEqual(numbers('👨‍👩‍👧‍👦 ok').slice(0, 2), [4, 1]);
  const [characters, japanese, sentences] = numbers('私は学生です。東京に住んでいます。猫が好きです！');
  assert.equal(characters, 24);
  assert.ok(japanese >= 10 && japanese <= 14, String(japanese));
  assert.equal(sentences, 3);
  assert.equal(numbers('今天天气很好。我们去公园。')[2], 2);
  assert.equal(count('ab\nabcé\nx').longest, 4);
  assert.equal(count('One one ONE two').unique, 2);
});

test('LK-808 a long text counted in parts gives the same numbers as a short one repeated', () => {
  const part = 'The quick brown fox jumps over the lazy dog. It isn’t tired!\nA second line in e.g. this paragraph.\n\n', times = 900;
  const one = count(part), all = count(part.repeat(times));
  for (const name of ['characters', 'words', 'letters', 'sentences', 'paragraphs']) assert.equal(all[name], one[name] * times, name);
  assert.equal(all.words, words(part.repeat(times)).length);
  assert.equal(all.lines, 3 * times + 1);
  // Only what changed is counted again, and stopping in between loses nothing.
  const counter = createTextCounter(), full = text => { const steps = counter(text); for (let n = 1; ; n++) { const { done, value } = steps.next(); if (done) return { n, value }; } };
  const text = part.repeat(times), half = counter(text);
  half.next(); half.next(); half.return();
  full(text);
  const second = full('X ' + text);
  assert.ok(second.n < 10, `${second.n} parts were counted again`);
  assert.equal(second.value.words, one.words * times + 1);
});

test('a long run of numbers in front of sentences has as many sentences as the whole text', () => {
  // "1. 1." is one sentence, so the place of each one depends on where the run began.
  for (const length of [14000, 14002, 26000]) for (const [start, unit, end] of [['A.B. Mr. Smith went. ', '1. ', 'A.B.  A.B. '], ['Go. ', '1. ', 'end here.'], ['Go. ', '1) ', 'end here.'], ['One two ', '1. ', 'End here. And more.']]) {
    const text = start + unit.repeat(Math.ceil(length / unit.length)) + end;
    assert.equal(count(text).sentences, sentences(text).length, JSON.stringify([start, unit, end, length]));
  }
});

test('LK-410 a text with 300,000 lines can be counted', () => {
  const { lines, longest } = count('ab\n'.repeat(300000));
  assert.deepEqual([lines, longest], [300001, 2]);
});

test('LK-809 the outline lists the headings of the Markdown preview', () => {
  const samples = ['# Real & <x> title\n```sh\n# apt update\n```\n~~~py\n## comment\n~~~\n## Next ##\n', '````\n```\n# no\n```\n````\n# yes', '``` a`b\n# yes', '```\n# never closed', '    # code\n   # yes\n#no\n####### no\n#\n# #\n#\ttab',
    '- item\n  ```sh\n  # comment\n  ```\n\n# yes', '    ```\n# yes\n    ```\n', '<!--\n# hidden\n-->\n# yes', '<!-- one --> \n# yes', 'text\n~~~~ info ~\n# no\n~~~\n# no\n~~~~~\n# yes', '# **Bold** `code`'];
  for (const sample of samples) {
    const shown = marked.lexer(sample).filter(token => token.type === 'heading').map(({ depth, text }) => [depth, text]).filter(([, text]) => text);
    assert.deepEqual(outline(sample).map(({ level, text }) => [level, text]), shown, sample);
  }
  const nested = '1. item\n\n    ```sh\n# not indented\n    ```\n\n';
  assert.deepEqual(outline(nested + '# yes'), [{ index: nested.length, level: 1, text: 'yes' }]);
});

test('LK-420, LK-814 text returns to the bytes it was read from', () => {
  const every = Array.from({ length: 256 }, (_, i) => i);
  // Node 22 itself decodes Windows-1252 wrongly, browsers do not. So this text does not come from decodeText().
  assert.deepEqual([...encodeText(every.map(windows1252Char).join(''), { encoding: 'windows-1252' }).bytes], every);
  const samples = [
    [...'caf\xe9 r\xe9sum\xe9'].map(char => char.charCodeAt(0)),
    [0xef, 0xbb, 0xbf, 0x61, 0xc3, 0xa9], [0xff, 0xfe, 0x61, 0, 0xe9, 0, 0x3d, 0xd8, 0x00, 0xde], [0xfe, 0xff, 0, 0x61, 0, 0xe9],
    [0xff, 0xfe, 0, 0, 0x61, 0, 0, 0, 0x00, 0xf6, 0x01, 0], [0x61, 0x62, 0x63],
  ];
  for (const bytes of samples) {
    const found = decodeText(new Uint8Array(bytes)), { bytes: written, missing } = encodeText(found.text, { encoding: found.encoding, bom: found.bom > 0 });
    assert.deepEqual([...written], bytes, found.label);
    assert.deepEqual(missing, []);
  }
  const { bytes, missing } = encodeText('a→b→€\u0080', { encoding: 'windows-1252' });
  assert.deepEqual(missing, ['→', '\u0080']);
  assert.deepEqual([...bytes], [97, 63, 98, 63, 128, 63]);
});
