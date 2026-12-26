// Text Studio: undo, Tab and lists, line numbers, search, transforms, statistics, files, and long texts.
import assert from 'node:assert/strict';
import { exportedFile } from '../browser.mjs';
import { inWebKit } from '../other-browsers.mjs';

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const editorOf = (page) => page.locator('[data-editor]');
const valueOf = (page) => editorOf(page).inputValue();
const selectionOf = (page) => editorOf(page).evaluate((node) => [node.selectionStart, node.selectionEnd]);
const statusOf = (page) => page.locator('#tool-widget [role=status]').first().textContent();
const click = (page, selector) => page.locator(selector).first().evaluate((node) => node.click());
const menu = (page, action) => click(page, `[data-menu-action="${action}"]`);
const transform = (page, name) => click(page, `[data-transforms] [data-transform="${name}"]`);
// Long texts take the browser a long time when they are typed in.
const setText = (page, value) => editorOf(page).evaluate((node, text) => { node.value = text; node.dispatchEvent(new Event('input', { bubbles: true })); }, value);
const select = (page, start, end = start) => editorOf(page).evaluate((node, [from, to]) => { node.focus(); node.setSelectionRange(from, to); }, [start, end]);
// Waits until `read` returns something that `right` accepts.
async function until(read, right, message, time = 30000) {
  const end = Date.now() + time;
  let last;
  do { last = await read(); if (right(last)) return last; await wait(50); } while (Date.now() < end);
  return assert.fail(`${message}: ${JSON.stringify(last)?.slice(0, 500)}`);
}
const file = (name, content) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
async function openFile(page, name, content) {
  await page.locator('[data-open]').setInputFiles(file(name, content));
  await until(() => statusOf(page), (text) => text.startsWith(`Loaded ${name}.`), `${name} does not open`, 40000);
}
async function replaceAll(page, wanted, fresh, { word = false } = {}) {
  await page.locator('[data-find]').evaluate((node, text) => { node.value = text; node.dispatchEvent(new Event('input', { bubbles: true })); }, wanted);
  await page.locator('[data-replace]').evaluate((node, text) => { node.value = text; }, fresh);
  await page.locator('[data-find-word]').evaluate((node, on) => { node.checked = on; }, word);
  await click(page, '[data-replace-all]');
  return valueOf(page);
}
// The name and the bytes of the file that a Save button makes
const save = (page, kind) => exportedFile(page, () => menu(page, 'save:' + kind));

export const checks = [];
const check = (numbers, name, run, options = {}) => checks.push({
  tool: 'text-suite',
  name: numbers.split(' ').map((number) => 'LK-' + number).join(', ') + ' ' + name,
  async run({ open }) {
    const session = await open(options);
    const page = await session.openTool('text-suite');
    await run(page, session);
    assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
  },
});

for (const plainHttp of [false, true]) check('012', `Tab indents the selected lines, Shift+Tab takes it back, and Escape then Tab leaves the editor${plainHttp ? ' over plain HTTP' : ''}`, async (page) => {
  await editorOf(page).click();
  await page.keyboard.type('alpha\nbeta\ngamma');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Tab');
  assert.equal(await valueOf(page), '    alpha\n    beta\n    gamma');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await valueOf(page), 'alpha\nbeta\ngamma');
  await page.keyboard.press('Control+z');
  assert.equal(await valueOf(page), '    alpha\n    beta\n    gamma');
  await page.keyboard.press('Control+y');
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Tab');
  assert.equal(await valueOf(page), 'alpha\nbeta\ngamma    ');
  await until(() => page.evaluate(() => localStorage.getItem('localkit:autosave-text') || ''), (text) => text.includes('gamma    '), 'Tab is not saved');
  for (const [keys, before] of [[['Escape', 'Tab'], false], [['Escape', 'Shift+Tab'], true]]) {
    await editorOf(page).focus();
    for (const key of keys) await page.keyboard.press(key);
    const place = await page.evaluate(() => document.querySelector('[data-editor]').compareDocumentPosition(document.activeElement));
    assert.ok(place & (before ? 2 : 4), `the focus did not leave with ${keys.join(', ')}`);
  }
  assert.equal(await valueOf(page), 'alpha\nbeta\ngamma    ');
}, { plainHttp, plainTab: true });

check('012', 'undo after Tab brings back text that was just typed', async (page) => {
  await editorOf(page).click();
  await page.keyboard.type('hello world, typed text');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Control+z');
  assert.equal(await valueOf(page), 'hello world, typed text');
  assert.deepEqual(await selectionOf(page), [0, 23]);
}, { plainTab: true });

check('087', 'Ctrl+Z takes back the last word and not everything typed', async (page) => {
  await editorOf(page).click();
  await page.keyboard.type('First paragraph.\nSecond one.');
  await page.keyboard.type(' Third wrod');
  await page.keyboard.press('Control+z');
  assert.equal(await valueOf(page), 'First paragraph.\nSecond one. Third ');
  await page.keyboard.press('Control+z');
  assert.equal(await valueOf(page), 'First paragraph.\nSecond one. ');
  for (let i = 0; i < 12; i++) await page.keyboard.press('Control+z');
  assert.equal(await valueOf(page), '');
  for (let i = 0; i < 12; i++) await page.keyboard.press('Control+Shift+z');
  assert.equal(await valueOf(page), 'First paragraph.\nSecond one. Third wrod');
});

check('087', 'text that was undone before new typing can be brought back', async (page) => {
  await editorOf(page).click();
  await page.keyboard.type('One hour of writing.');
  for (let i = 0; i < 6; i++) await page.keyboard.press('Control+z');
  assert.equal(await valueOf(page), '');
  await page.keyboard.type('x');
  await page.locator('[data-save-name]').evaluate((node) => node.focus());
  await editorOf(page).evaluate((node) => node.blur());
  await menu(page, 'redo');
  assert.equal(await valueOf(page), 'x');
  await menu(page, 'bring-back');
  assert.equal(await valueOf(page), 'One hour of writing.');
  await menu(page, 'bring-back');
  assert.equal(await valueOf(page), 'x');
});

check('012 087 810 812', 'every command is one step that brings back text and selection', async (page) => {
  const text = 'Alpha one\nBeta  two\n\nbeta two';
  await openFile(page, 'steps.txt', text);
  const steps = [
    ['Tab', () => page.keyboard.press('Tab')], ['Shift+Tab', () => page.keyboard.press('Shift+Tab'), '    Alpha one'],
    ...['bold', 'italic', 'strike', 'code', 'link', 'table', 'hr'].map((kind) => [kind, () => click(page, `[data-format="${kind}"]`)]),
    ...['h1', 'h2', 'ul', 'ol', 'task', 'quote'].map((kind) => [kind, () => click(page, `[data-format-line="${kind}"]`)]),
    ...['Uppercase', 'Lowercase', 'Title Case', 'Slugify', 'Sort lines A-Z', 'Reverse lines', 'Join lines', 'Lines to list', 'Remove extra spaces', 'Number lines'].map((name) => [name, () => transform(page, name)]),
    ['template', () => page.locator('[data-template]').evaluate((node) => { node.value = 'notes'; node.dispatchEvent(new Event('change', { bubbles: true })); })],
    ['replace all', () => replaceAll(page, 'beta', 'gamma')], ['replace one', () => click(page, '[data-replace-one]')],
    ['Enter in a list', () => page.keyboard.press('Enter'), '- item'], ['typing', () => page.keyboard.type('x')], ['Delete', () => page.keyboard.press('Delete')],
    ['new document', () => { click(page, '[data-create-open]'); return click(page, '[data-create-go]'); }],
    ['open', () => openFile(page, 'other.txt', 'other')],
  ];
  for (const [name, run, start] of steps) {
    if (start) { await page.locator('[data-editor]').fill(start + '\n' + text); await select(page, start.length); } else await select(page, 2, 17);
    const [before, selection] = [await valueOf(page), await selectionOf(page)];
    await run();
    const after = await valueOf(page);
    assert.notEqual(after, before, name);
    await menu(page, 'undo');
    assert.equal(await valueOf(page), before, `undo of ${name}`);
    assert.deepEqual(await selectionOf(page), selection, `selection after undo of ${name}`);
    await menu(page, 'redo');
    assert.equal(await valueOf(page), after, `redo of ${name}`);
    await menu(page, 'undo');
    if (start) await menu(page, 'undo');
    assert.equal(await valueOf(page), text, `back to the start after ${name}`);
  }
}, { plainTab: true });

check('087', 'undo steps: pasting, deleting words, long pauses, and the browser’s own undo', async (page) => {
  await editorOf(page).click();
  await page.keyboard.type('one');
  await wait(1200);
  await page.keyboard.type('two');
  await editorOf(page).evaluate(() => document.execCommand('insertText', false, ' pasted words'));
  for (const key of ['Backspace', 'Backspace', 'Control+Backspace']) await page.keyboard.press(key);
  const seen = [await valueOf(page)];
  await editorOf(page).evaluate(() => document.execCommand('undo'));
  seen.push(await valueOf(page));
  for (let i = 0; i < 6; i++) { await page.keyboard.press('Control+z'); seen.push(await valueOf(page)); }
  assert.ok(seen.includes('onetwo') && seen.includes('one') && seen.at(-1) === '', JSON.stringify(seen));
});

check('408', 'the preview follows formatting, transforms, undo, Replace all, lists and opened files', async (page) => {
  const preview = (right, message) => until(() => page.locator('[data-preview-view]').innerHTML(), right, message, 15000);
  await editorOf(page).fill('hello world');
  await click(page, '[data-mode-split]');
  await preview((html) => html.includes('hello world'), 'the preview is empty');
  await select(page, 0, 11);
  await page.keyboard.press('Control+b');
  await preview((html) => html.includes('<strong>hello world'), 'Bold is missing');
  await transform(page, 'Uppercase');
  await preview((html) => html.includes('<strong>HELLO WORLD'), 'Uppercase is missing');
  await menu(page, 'undo');
  await preview((html) => html.includes('<strong>hello world'), 'undo is missing');
  await menu(page, 'redo');
  await preview((html) => html.includes('<strong>HELLO WORLD'), 'redo is missing');
  await replaceAll(page, 'WORLD', 'moon');
  await preview((html) => html.includes('HELLO moon'), 'Replace all is missing');
  await page.locator('[data-editor]').fill('- item');
  await select(page, 6);
  await page.keyboard.press('Enter');
  await preview((html) => (html.match(/<li>/g) || []).length === 2, 'the new list item is missing');
  await click(page, '[data-mode-preview]');
  await openFile(page, 'other.md', '# Other file');
  await preview((html) => html.includes('Other file</h1>') && !html.includes('item'), 'the opened file is missing');
});

// The number that stands beside each row of the text box, and the line that is really there. The browser itself tells
// which character stands at a point of the page.
const numbersBesideLines = (page) => page.evaluate(() => {
  const editor = document.querySelector('[data-editor]'), box = editor.getBoundingClientRect(), numbers = [], found = [];
  const walker = document.createTreeWalker(document.querySelector('[data-gutter]'), NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) for (const match of node.data.matchAll(/\d+/g)) {
    const range = document.createRange();
    range.setStart(node, match.index);
    range.setEnd(node, match.index + match[0].length);
    const { top, height } = range.getBoundingClientRect();
    numbers.push({ y: top + height / 2, line: Number(match[0]) });
  }
  const rowHeight = parseFloat(getComputedStyle(editor).lineHeight) * box.height / editor.offsetHeight;
  let last = null;
  for (let y = Math.max(box.top, 80) + 12; y < Math.min(box.bottom, innerHeight) - 8; y += rowHeight / 3) {
    const place = document.caretPositionFromPoint(box.left + 11, y);
    if (place?.offsetNode !== editor) continue;
    const before = editor.value.slice(0, place.offset), line = before.split('\n').length, starts = !before || before.endsWith('\n');
    if (line < last) continue; // On the last line, WebKit counts from the beginning of the line.
    if (starts && last !== null && line !== last) {
      const beside = numbers.filter((number) => Math.abs(number.y - y - rowHeight / 6) < rowHeight / 2).map((number) => number.line);
      found.push({ line, beside });
    }
    last = line;
  }
  return found;
});
const paragraph = 'A paragraph that is long enough to wrap, with a hyphen-ated word, a/path/to/some/file.txt and “quotes” in it. ';
const wrapping = Array.from({ length: 60 }, (_, i) => [paragraph.repeat(1 + i % 4), '日本語の文章はどこでも折り返すことができます。'.repeat(i % 5), 'short', '', '\tTabs\tand  spaces   '.repeat(i % 9), 'x'.repeat(i * 5), 'é😀 '.repeat(i)][i % 7]).join('\n');
for (const [name, options, prepare] of [
  ['', {}, null],
  ['with scrollbars, a serif font of 17 pixels and an interface at 125 percent', { scrollbars: true, viewport: { width: 1440, height: 900 }, init: () => { if (location.protocol !== 'about:') localStorage.setItem('localkit:preferences', JSON.stringify({ uiScale: '125' })); } }, async (page) => {
    await page.locator('[data-font-family]').selectOption('serif');
    for (let i = 0; i < 4; i++) await click(page, '[data-font-inc]');
  }],
  ['on a phone', { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } }, null],
]) check('409', `every line has its number beside it when lines wrap${name && ' ' + name}`, async (page) => {
  await prepare?.(page);
  await setText(page, wrapping);
  await page.locator('.editor-with-gutter').evaluate((node) => node.scrollIntoView({ block: 'center' }));
  for (const part of [0, 0.4, 1]) {
    await editorOf(page).evaluate((node, share) => { node.scrollTop = share * node.scrollHeight; }, part);
    await wait(300);
    const rows = await numbersBesideLines(page);
    assert.ok(rows.length >= 3, `only ${rows.length} lines are visible`);
    for (const { line, beside } of rows) assert.deepEqual(beside, [line], `beside line ${line} at ${part}: ${JSON.stringify(rows)}`);
  }
  // After an edit, WebKit counts each place from the beginning of the part that was edited.
  if (inWebKit) return;
  // Typing makes a line wrap that did not wrap before.
  await editorOf(page).evaluate((node) => { node.scrollTop = 0; node.focus(); node.setSelectionRange(0, 0); });
  await page.keyboard.type('new line\nand another one\n');
  await editorOf(page).evaluate(() => document.execCommand('insertText', false, 'many words '.repeat(20)));
  await wait(300);
  const rows = await numbersBesideLines(page);
  for (const { line, beside } of rows) assert.deepEqual(beside, [line], JSON.stringify(rows));
}, options);

// Whether a place in the text can be seen, on the screen and in the text box.
const visible = (page, offset) => page.evaluate((wanted) => {
  const editor = document.querySelector('[data-editor]'), box = editor.getBoundingClientRect(), at = (x, y) => document.caretPositionFromPoint(x, y);
  const left = box.left + 11, right = box.right - 20, places = [];
  for (let y = Math.max(box.top, 70) + 3; y < Math.min(box.bottom, innerHeight) - 3; y += 6) {
    const [first, last] = [at(left, y), at(right, y)];
    if (first?.offsetNode === editor && last?.offsetNode === editor) places.push([first.offset, last.offset]);
  }
  return places.some(([first, last]) => first <= wanted && wanted <= last);
}, offset);
const longText = Array.from({ length: 900 }, (_, i) => `line ${i + 1}${[300, 500, 700].includes(i + 1) ? ' needle' : ''}`).join('\n');
check('415', 'Find next shows each match, also when lines wrap or do not wrap at all', async (page) => {
  for (const [text, wrap] of [[longText, true], [longText.replace(/line (\d+)$/gm, (line) => paragraph.repeat(3) + line), true], [longText.replaceAll('needle', ' '.repeat(3000) + 'needle'), false]]) {
    await page.locator('[data-wrap-toggle]').setChecked(wrap, { force: true });
    await setText(page, text);
    await select(page, 0);
    await editorOf(page).evaluate((node) => { node.scrollTop = 0; });
    await page.evaluate(() => scrollTo(0, 0));
    await page.locator('[data-find]').evaluate((node) => { node.value = 'NEEDLE'; node.dispatchEvent(new Event('input', { bubbles: true })); });
    const places = Array.from(text.matchAll(/needle/g), (match) => match.index);
    for (const [i, place] of [...places, places[0]].entries()) {
      await click(page, '[data-find-next]');
      await wait(100);
      assert.deepEqual(await selectionOf(page), [place, place + 6]);
      assert.ok(await visible(page, place), `match ${i + 1} cannot be seen${wrap ? '' : ' without wrapping'}`);
      assert.equal(await statusOf(page), `Match ${i % 3 + 1} of 3.`);
    }
  }
  await click(page, '[data-mode-preview]');
  await menu(page, 'find-next');
  assert.ok(await editorOf(page).isVisible(), 'the match is not shown from the preview');
});

check('409 415', 'the outline and typewriter scroll find their line below wrapped ones', async (page) => {
  const text = paragraph.repeat(200).replaceAll('it. ', 'it.\n\n').replace(/$/, '\n# The heading\n') + paragraph.repeat(400);
  await setText(page, text);
  const place = text.indexOf('# The heading');
  await click(page, '[data-outline-line]');
  await wait(100);
  assert.ok(await visible(page, place), 'the heading cannot be seen');
  await editorOf(page).evaluate((node) => { node.scrollTop = 0; });
  await page.locator('[data-typewriter]').setChecked(true, { force: true });
  await select(page, text.length - 40);
  await page.keyboard.press('ArrowRight');
  await wait(100);
  assert.ok(await visible(page, text.length - 39), 'typewriter scroll loses the cursor');
});

check('410', 'a file with 130,000 lines opens, can be edited, and is saved', async (page) => {
  page.setDefaultTimeout(60000);
  await openFile(page, 'big.log', 'x\n'.repeat(130000));
  await select(page, 0);
  await page.keyboard.type('Z');
  await until(() => page.locator('[data-stats]').textContent(), (text) => text.includes('130000 lines'), 'the statistics are missing', 30000);
  await until(() => page.evaluate(() => JSON.parse(localStorage.getItem('localkit:autosave-text'))), (state) => state?.inFile || state?.text?.startsWith('Zx'), 'the file is not saved', 30000);
});

check('410', 'a key press in a text of 5 MB costs the page little', async (page) => {
  page.setDefaultTimeout(60000);
  await openFile(page, 'big.log', '2026-01-05 12:00:00 INFO worker finished the job and stored the result in time\n'.repeat(62000));
  const times = await editorOf(page).evaluate((node) => Array.from({ length: 20 }, () => {
    const start = performance.now();
    node.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
    return performance.now() - start;
  }));
  assert.ok(Math.min(...times) < 40, `${times.map(Math.round)} ms`);
  // Commands take the same quick way as typing, and are undone the same way.
  await select(page, 79);
  await page.keyboard.type('- a');
  for (const [key, expected] of [['Enter', '- a\n- 2026-'], ['Tab', '- a\n-     2'], ['Control+z', '- a\n- 2026-'], ['Control+z', '- a2026-01-']]) {
    await page.keyboard.press(key);
    assert.equal((await valueOf(page)).slice(79, 90), expected.padEnd(11, '0').slice(0, 11), key);
  }
});

check('411', 'an input method that accepts a word with Enter does not start a new list item', async (page, session) => {
  const cdp = await session.context.newCDPSession(page);
  await editorOf(page).click();
  await page.keyboard.type('- ');
  await cdp.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
  assert.equal(await valueOf(page), '- にほん');
  await cdp.send('Input.insertText', { text: '日本' });
  assert.equal(await valueOf(page), '- 日本');
  // The word is one step, without the letters in between.
  await cdp.send('Input.imeSetComposition', { text: 'ご', selectionStart: 1, selectionEnd: 1 });
  await until(() => page.locator('[data-stats]').textContent(), (text) => text.startsWith('5 char'), 'the word is not counted');
  await cdp.send('Input.insertText', { text: '語' });
  await wait(1200);
  await page.keyboard.press('Enter');
  assert.equal(await valueOf(page), '- 日本語\n- ');
  await page.keyboard.press('Control+z');
  assert.equal(await valueOf(page), '- 日本語');
  await page.keyboard.press('Control+z');
  assert.ok(['- 日本', '- '].includes(await valueOf(page)), await valueOf(page));
});

check('413 414', 'Replace all and Replace one change only what was searched for', async (page) => {
  const replace = async (text, ...rest) => { await editorOf(page).fill(text); return replaceAll(page, ...rest); };
  assert.equal(await replace('İstanbul foo bar foo', 'foo', 'XYZ'), 'İstanbul XYZ bar XYZ');
  assert.equal(await replace('дом домашний дома', 'дом', 'X', { word: true }), 'X домашний дома');
  assert.equal(await replace('caf café', 'caf', 'X', { word: true }), 'X café');
  assert.equal(await replace('cat catalog concat', 'cat', '$&', { word: true }), '$& catalog concat');
  await editorOf(page).fill('İİ a foo b foo');
  await select(page, 0);
  await replaceAll(page, 'nothing', '');
  await page.locator('[data-find]').evaluate((node) => { node.value = 'foo'; });
  await page.locator('[data-replace]').evaluate((node) => { node.value = 'X'; });
  await click(page, '[data-replace-one]');
  assert.equal(await valueOf(page), 'İİ a X b foo');
  await click(page, '[data-replace-one]');
  assert.equal(await valueOf(page), 'İİ a X b X');
});

check('416 417 812', 'transforms handle accents and addresses, and keep the selection', async (page) => {
  const apply = async (text, name) => { await editorOf(page).fill(text); await transform(page, name); return valueOf(page); };
  assert.equal(await apply('élan vital über alles, öl', 'Title Case'), 'Élan Vital Über Alles, Öl');
  assert.equal(await apply('MAIL ME AT BOB@SITE.ORG OR SEE V1.B. ÉTÉ IS HOT. OK', 'Sentence case'), 'Mail me at bob@site.org or see v1.b. Été is hot. Ok');
  assert.equal(await apply('Crème brûlée à la carte', 'Slugify'), 'creme-brulee-a-la-carte');
  assert.equal(await apply('Привет мир', 'Slugify'), 'привет-мир');
  assert.equal(await apply('🎉 !', 'Slugify'), '🎉 !');
  assert.equal(await apply('b\na\nb\n', 'Sort lines A-Z'), 'a\nb\nb\n');
  assert.equal(await apply('b\na\n', 'Number lines'), '1. b\n2. a\n');
  await editorOf(page).fill('Alpha one\nBeta two\nGamma three');
  await select(page, 10, 14);
  await transform(page, 'Uppercase');
  await transform(page, 'Lowercase');
  assert.equal(await valueOf(page), 'Alpha one\nbeta two\nGamma three');
  assert.equal(await statusOf(page), 'Applied: Lowercase (selection).');
});

check('418', 'the extractors stop at punctuation and read words of every script', async (page) => {
  const extract = async (text, kind) => { await editorOf(page).fill(text); await click(page, `[data-extract="${kind}"]`); return (await page.locator('[data-extract-out]').textContent()).split('\n'); };
  assert.deepEqual(await extract('See https://site.org/page. Also https://site.org, and https://en.wikipedia.org/wiki/Mercury_(planet).', 'urls'), ['https://site.org/page', 'https://site.org', 'https://en.wikipedia.org/wiki/Mercury_(planet)']);
  assert.deepEqual(await extract('Write to ann@example.com. Or bob@site.co.uk, please.', 'emails'), ['ann@example.com', 'bob@site.co.uk']);
  assert.deepEqual(await extract('I bought 5, 6 and 1,234.5 or -3', 'numbers'), ['5', '6', '1,234.5', '-3']);
  assert.deepEqual(await extract('Größe café größe мир мир мир a', 'freq'), ['3× мир', '2× größe', '1× café']);
  assert.deepEqual(await extract('#abc #12345 #a1b2c3 #a1b2c3 #deadbeef #abcdefg', 'colors'), ['#abc', '#a1b2c3', '#deadbeef']);
});

const TEXT_1252 = Buffer.from('na\xefve fa\xe7ade \x96 \x93\xe7a va\x94 \x80 5', 'latin1');
check('420 814', 'a file keeps its encoding and its line endings', async (page) => {
  const same = async (name, bytes, shown, kind = 'txt') => {
    await openFile(page, name, bytes);
    if (shown) assert.equal(await valueOf(page), shown);
    assert.deepEqual((await save(page, kind)).bytes, Buffer.from(bytes), name);
  };
  await same('legacy.txt', TEXT_1252, 'naïve façade – “ça va” € 5');
  assert.match(await statusOf(page), /Windows-1252/);
  await same('dos.txt', 'one\r\ntwo\r\n\r\nthree\r\n', 'one\ntwo\n\nthree\n');
  await same('dos.txt', 'one\r\ntwo\r\n', 'one\ntwo\n', 'md');
  await same('mac.txt', 'one\rtwo\r', 'one\ntwo\n');
  await same('wide.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('é\r\n😀', 'utf16le')]), 'é\n😀');
  await same('mark.txt', '\ufeffé\n', 'é\n');
  await same('plain.txt', 'é\n', 'é\n');
  // A character that the old encoding does not have
  await openFile(page, 'legacy.txt', TEXT_1252);
  await page.keyboard.press('Control+Home');
  await editorOf(page).focus();
  await page.keyboard.type('→');
  assert.match((await save(page, 'txt')).bytes.toString('utf8'), /→/);
  assert.match(await statusOf(page), /stored as UTF-8, because Windows-1252 has no “→”/);
  await openFile(page, 'mixed.txt', 'a\r\nb\r\nc\nd');
  assert.match(await statusOf(page), /line endings are mixed. Saving writes CRLF/);
  // Undo brings back the file before, and a reload keeps how it is saved.
  await openFile(page, 'legacy.txt', TEXT_1252);
  await openFile(page, 'new.txt', 'new\n');
  await menu(page, 'undo');
  await until(() => page.evaluate(() => localStorage.getItem('localkit:autosave-text') + localStorage.getItem('localkit:autosave-text2')), (text) => /fa\u00e7ade/.test(text), 'not saved');
  assert.deepEqual(await save(page, 'txt'), { name: 'legacy.txt', bytes: TEXT_1252 });
  await wait(1500);
  await page.reload();
  await until(() => statusOf(page).catch(() => ''), (text) => /Restored/.test(text), 'not restored');
  assert.deepEqual(await save(page, 'txt'), { name: 'legacy.txt', bytes: TEXT_1252 });
});

check('808', 'the statistics count sentences, words and characters of every script', async (page) => {
  const stats = async (text) => { await editorOf(page).fill(text); await wait(50); return page.locator('[data-stats]').textContent(); };
  assert.match(await stats('私は学生です。東京に住んでいます。猫が好きです！'), /^24 chars · 1[0-4] words · 3 sentences/);
  assert.match(await stats('👨‍👩‍👧‍👦 ok'), /^4 chars · 1 word ·/);
  assert.match(await page.locator('[data-stats-panel]').textContent(), /Longest line: 4 chars/);
  await select(page, 0, 11);
  await until(() => page.locator('[data-cursor-pos]').textContent(), (text) => / 1 selected$/.test(text), 'the emoji is not counted as one');
});

check('809', 'the outline leaves out comments in code blocks', async (page) => {
  await editorOf(page).fill('# Real title\n```sh\n# apt update\n```\n~~~py\n## comment\n~~~\n## Second');
  assert.deepEqual(await page.locator('[data-outline-line]').allTextContents(), ['H1 · Real title', 'H2 · Second']);
});

check('810', 'the second Enter ends a task list', async (page) => {
  await editorOf(page).click();
  await page.keyboard.type('- [ ] milk');
  await page.keyboard.press('Enter');
  assert.equal(await valueOf(page), '- [ ] milk\n- [ ] ');
  await page.keyboard.press('Enter');
  assert.equal(await valueOf(page), '- [ ] milk\n');
});

check('811', 'equal texts are reported as identical', async (page) => {
  const diff = async (one, two) => {
    await editorOf(page).evaluate((node, text) => { node.value = text; node.dispatchEvent(new Event('input', { bubbles: true })); }, one);
    await page.locator('[data-diff-other]').evaluate((node, text) => { node.value = text; }, two);
    await click(page, '[data-run-diff]');
    return page.locator('[data-diff-out]').textContent();
  };
  await click(page, '[data-mode-diff]');
  assert.equal(await diff('alpha\nbeta', 'alpha\nbeta'), 'Identical.');
  assert.equal(await diff('', ''), 'Identical.');
  assert.equal(await diff('alpha\nbeta', 'alpha'), '  alpha+ beta');
});

check('813', 'files keep names in other scripts', async (page) => {
  await editorOf(page).fill('text');
  for (const [name, expected] of [['отчёт', 'отчёт.txt'], ['v1.2 notes', 'v1.2 notes.txt'], ['///', 'document.txt'], ['a/b', 'a-b.txt'], ['done.txt', 'done.txt']]) {
    await page.locator('[data-save-name]').evaluate((node, value) => { node.value = value; }, name);
    const { name: saved } = await save(page, 'txt');
    // Playwright's WebKit writes _ for each blank in the name of a download.
    assert.equal(inWebKit ? saved.replaceAll('_', ' ') : saved, expected);
  }
});

checks.push({
  tool: 'document-suite',
  name: 'LK-813 Document Studio names a PDF after a title in another script',
  async run({ open }) {
    const page = await (await open()).openTool('document-suite');
    for (const [title, expected] of [['Счёт на оплату', 'счёт-на-оплату.pdf'], ['Invoice no. 5!', 'invoice-no-5.pdf'], ['!?', 'document.pdf']]) {
      await page.locator('[data-doc-title]').evaluate((node, value) => { node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); }, title);
      await click(page, '[data-generate]');
      await until(() => page.locator('#tool-widget a[download]').evaluateAll((links) => links.map((link) => link.download)), (names) => names.includes(expected), `no ${expected}`, 20000);
    }
  },
}, {
  tool: 'text-suite',
  name: 'the saved text of version 1.1.0 opens',
  async run({ open }) {
    const session = await open({ init: () => { if (location.protocol !== 'about:' && !localStorage.getItem('localkit:autosave-text')) localStorage.setItem('localkit:autosave-text', JSON.stringify({ text: 'Old text\nline 2', name: 'my-old', wrap: false })); } });
    const page = await session.openTool('text-suite');
    await until(() => valueOf(page), (text) => text === 'Old text\nline 2', 'the text does not come back');
    assert.equal(await page.locator('[data-wrap-toggle]').isChecked(), false);
    assert.deepEqual({ ...(await save(page, 'txt')), bytes: 0 }, { name: 'my-old.txt', bytes: 0 });
  },
});
