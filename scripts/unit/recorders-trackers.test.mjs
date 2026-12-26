import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

// Two tabs of one browser: each has its own copy of src/storage.js and its own view of localStorage. What one tab stores
// reaches the other after a moment, and the last one to arrive counts, as in Chromium.
const disk = new Map();
const tabs = [];
const LAG = 20;
// These tests have a clock of their own, which only moves in wait(). It takes one timer after the other, so their order
// does not depend on how busy the computer is.
const timers = new Map();
let now = Date.now(), lastTimer = 0;
Date.now = () => now;
const later = (action, time = 0) => { timers.set(++lastTimer, { action, at: now + time }); return lastTimer; };
const pause = (time) => new Promise((done) => later(done, time));
async function wait(time) {
  const end = now + time;
  for (;;) {
    await new Promise(setImmediate); // what already runs goes on first
    const [next] = [...timers].filter(([, { at }]) => at <= end).sort(([a, x], [b, y]) => x.at - y.at || a - b);
    if (!next) break;
    timers.delete(next[0]);
    now = next[1].at;
    next[1].action();
  }
  now = end;
}
async function openTab(name) {
  const tab = { view: new Map(disk), sent: 0, storage: [], messages: [] };
  tab.localStorage = new Proxy({
    getItem: (key) => tab.view.get(key) ?? null,
    setItem: (key, value) => tab.write(key, String(value)),
    removeItem: (key) => tab.write(key, null),
  }, { ownKeys: () => [...tab.view.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });
  tab.write = (key, value) => {
    const oldValue = tab.view.get(key) ?? null;
    if (value === null) tab.view.delete(key); else tab.view.set(key, value);
    tab.sent++;
    later(() => {
      if (value === null) disk.delete(key); else disk.set(key, value);
      for (const other of tabs) later(() => {
        if (other === tab) { tab.sent--; return; }
        // A tab with writes on the way keeps its own value, because that one arrives last.
        if (!other.sent) { if (value === null) other.view.delete(key); else other.view.set(key, value); }
        for (const listener of other.storage) listener({ key, newValue: value, oldValue });
      }, LAG);
    }, LAG);
  };
  globalThis.localStorage = tab.localStorage;
  globalThis.BroadcastChannel = class {
    addEventListener(type, listener) { tab.messages.push(listener); }
    postMessage(data) { for (const other of tabs) if (other !== tab) for (const listener of other.messages) later(() => listener({ data: structuredClone(data) }), 1); }
  };
  globalThis.addEventListener = (type, listener) => { if (type === 'storage') tab.storage.push(listener); };
  tabs.push(tab);
  const storage = await import('../../src/storage.js?tab=' + name);
  delete globalThis.addEventListener;
  // Every call runs with the storage of its own tab.
  tab.run = (action) => { globalThis.localStorage = tab.localStorage; return action(storage); };
  for (const list of [tab.storage, tab.messages]) list.forEach((listener, i) => { list[i] = (event) => tab.run(() => listener(event)); });
  return tab;
}
// Timers that src/storage.js sets belong to the tab that is running.
globalThis.setTimeout = (action, time, ...values) => { const view = globalThis.localStorage; return later(() => { if (view) globalThis.localStorage = view; action(...values); }, time); };
globalThis.clearTimeout = (timer) => timers.delete(timer);

const add = (item) => (list) => [...list, item];
const entries = (key) => JSON.parse(disk.get('localkit:' + key) ?? 'null');

test('LK-137 a change is applied to the newest value, and two changes in the same moment are both kept', async () => {
  const one = await openTab('one'), two = await openTab('two');
  assert.equal(one.run((storage) => storage.changeStored('countdowns', [], add({ name: 'A', at: '1' }))), true);
  await wait(100);
  two.run((storage) => storage.changeStored('countdowns', [], add({ name: 'B', at: '1' })));
  await wait(100);
  assert.deepEqual(entries('countdowns').map(({ name }) => name), ['A', 'B']);
  // Both start from the same text.
  one.run((storage) => { storage.changeStored('countdowns', [], add({ name: 'C', at: '1' })); storage.changeStored('countdowns', [], add({ name: 'D', at: '1' })); });
  two.run((storage) => storage.changeStored('countdowns', [], add({ name: 'E', at: '1' })));
  await wait(700);
  assert.deepEqual(entries('countdowns').map(({ name }) => name).sort(), ['A', 'B', 'C', 'D', 'E']);
  // The same with a change that takes time, such as encrypting.
  const slowly = (item) => async (list) => { await pause(30); return [...list, item]; };
  const results = [one.run((storage) => storage.changeStored('snippets', [], slowly({ name: 'x', body: '1' }))), two.run((storage) => storage.changeStored('snippets', [], slowly({ name: 'y', body: '2' })))];
  await wait(900);
  assert.deepEqual(await Promise.all(results), [true, true]);
  assert.deepEqual(entries('snippets').map(({ name }) => name).sort(), ['x', 'y']);
});

test('LK-137 a change is not repeated after an erase or an import in another tab', async () => {
  const [one, two] = tabs;
  await wait(100);
  one.run((storage) => storage.changeStored('kanban', { todo: [] }, (board) => ({ ...board, todo: [...board.todo, 'card'] })));
  two.run(() => { localStorage.removeItem('localkit:kanban'); });
  await wait(600);
  assert.equal(entries('kanban'), null);
  one.run((storage) => storage.changeStored('kanban', { todo: [] }, (board) => ({ ...board, todo: [...board.todo, 'card'] })));
  await wait(60);
  two.run(() => localStorage.setItem('localkit:kanban', '{"todo":["imported"]}'));
  await wait(600);
  assert.deepEqual(entries('kanban'), { todo: ['imported'] });
});

test('LK-137 the listener hears of changes in both tabs, and a change can leave the value as it is', async () => {
  const [one, two] = tabs;
  let heard = 0;
  const end = two.run((storage) => storage.watchStored('budget', () => { heard++; }));
  one.run((storage) => storage.changeStored('budget', [], add({ label: 'rent', amount: 5, kind: 'out' })));
  await wait(100);
  assert.equal(heard, 1);
  assert.equal(two.run((storage) => storage.changeStored('budget', [], () => undefined)), true);
  assert.equal(heard, 1);
  const fallback = [];
  two.run((storage) => storage.changeStored('other', fallback, (list) => { list.push(1); return list; }));
  assert.deepEqual(fallback, [], 'the fallback stays as it is');
  end();
  two.run((storage) => storage.changeStored('budget', [], () => []));
  assert.equal(heard, 1);
});

test('LK-683 LK-137 text typed in two tabs is joined', async () => {
  const { mergeText } = await import('../../src/shared/merge-text.js');
  for (const [before, theirs, mine, joined] of [
    ['', 'hello', 'world', 'hello\nworld'],
    ['abc', 'abc', 'abcd', 'abcd'],
    ['abc', 'abcd', 'abc', 'abcd'],
    ['one two three', 'ONE two three', 'one two THREE', 'ONE two THREE'],
    ['one two three', 'one two THREE', 'ONE two three', 'ONE two THREE'],
    ['list:', 'list:\n- milk', 'list:\n- eggs', 'list:\n- milk\n- eggs'],
    ['a😀b', 'a😁b', 'a😀bc', 'a😁bc'],
    ['same', 'other', 'other', 'other'],
  ]) assert.equal(mergeText(before, theirs, mine), joined, JSON.stringify([before, theirs, mine]));
});

test('LK-487 recordings are named after the format that the browser has recorded', async () => {
  const { recordingName } = await import('../../src/shared/recordings.js');
  const time = new Date(2026, 0, 31, 9, 5, 7);
  for (const [what, type, name] of [
    ['camera-recording', 'video/mp4;codecs=avc1', 'camera-recording-2026-01-31T09-05-07.mp4'],
    ['audio-recording', 'audio/mp4', 'audio-recording-2026-01-31T09-05-07.m4a'],
    ['audio-recording', 'audio/ogg; codecs=opus', 'audio-recording-2026-01-31T09-05-07.ogg'],
    ['screen-recording', 'video/webm;codecs=vp8,opus', 'screen-recording-2026-01-31T09-05-07.webm'],
    ['camera-photo', 'image/png', 'camera-photo-2026-01-31T09-05-07.png'],
  ]) assert.equal(recordingName(what, type, time), name);
});

test('LK-844 LK-845 captured images that are no pictures are left out', async () => {
  const { usablePart, faultIn } = await import('../../src/shared/stored.js');
  const image = 'data:image/png;base64,AAAA';
  assert.deepEqual(usablePart('clipboard-history', [{ image }, { image: '"><h1>x</h1>' }, { image: 'https://example.test/a.png' }, { text: 'a' }, 5]), [{ image }, { text: 'a' }]);
  assert.match(faultIn('clipboard-history', [{ image: 'x' }]), /must be a picture/);
});

test('LK-259 UPC-E codes are read, and codes with a wrong check digit are not', async () => {
  const { readUpcE } = await import('../../src/shared/barcodes.js');
  const { default: bwip } = await import('bwip-js');
  const widths = (text) => {
    const [{ sbs }] = bwip.raw({ bcid: 'upce', text });
    return [9, ...sbs, 9];
  };
  for (const text of ['01234565', '04252614', '00123457', '01200003', '09876562', '12345670']) {
    const expected = text;
    let bars;
    try { bars = widths(text); } catch { continue; } // not a valid number
    assert.equal(readUpcE(bars), expected);
    const [quiet, ...rest] = bars;
    assert.equal(readUpcE([quiet * 3, ...rest.map((width) => width * 3 + (width % 2 ? 0.6 : -0.6))]), expected, 'uneven widths');
    const swapped = [...bars], at = swapped.findIndex((width, i) => i > 3 && width !== swapped[i + 1]);
    [swapped[at], swapped[at + 1]] = [swapped[at + 1], swapped[at]];
    assert.notEqual(readUpcE(swapped), expected);
  }
});

test('LK-259 bar codes and 2D codes are read from pixels, also turned and white on black', async () => {
  const { readCodes } = await import('../../src/shared/barcodes.js');
  const { default: bwip } = await import('bwip-js');
  // Paints a code: `rows` of 0 and 1 with `scale` pixels each, inside a white border.
  const paint = (rows, scale, border = 10) => {
    const width = (rows[0].length + border * 2) * scale, height = (rows.length + border * 2) * scale;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    rows.forEach((row, y) => row.forEach((dark, x) => {
      if (!dark) return;
      for (let i = 0; i < scale * scale; i++) data.fill(0, ((y + border) * scale + Math.floor(i / scale)) * width * 4 + ((x + border) * scale + i % scale) * 4, ((y + border) * scale + Math.floor(i / scale)) * width * 4 + ((x + border) * scale + i % scale) * 4 + 3);
    }));
    return { width, height, data };
  };
  const rowsOf = (bcid, text) => {
    const [{ sbs, pixs, pixx }] = bwip.raw({ bcid, text });
    if (sbs) { const row = sbs.flatMap((width, i) => Array(width).fill(i % 2 ? 0 : 1)); return Array(30).fill(row); }
    return Array.from({ length: pixs.length / pixx }, (_, y) => [...pixs.slice(y * pixx, (y + 1) * pixx)]);
  };
  const turn = ({ width, height, data }) => {
    const turned = { width: height, height: width, data: new Uint8ClampedArray(data.length) };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) turned.data[(x * height + height - 1 - y) * 4 + c] = data[(y * width + x) * 4 + c];
    return turned;
  };
  const invert = ({ data, ...size }) => ({ ...size, data: data.map((value, i) => i % 4 === 3 ? value : 255 - value) });
  for (const [bcid, text, format] of [['ean13', '5901234123457', 'ean_13'], ['ean8', '96385074', 'ean_8'], ['upca', '036000291452', 'upc_a'], ['upce', '01234565', 'upc_e'], ['code128', 'LocalKit-128', 'code_128'], ['code39', 'LOCALKIT 39', 'code_39'], ['qrcode', 'https://example.test/', 'qr_code'], ['datamatrix', 'data matrix', 'data_matrix']]) {
    const picture = paint(rowsOf(bcid, text), 3), expected = [{ rawValue: text, format }];
    assert.deepEqual(await readCodes(picture), expected, bcid);
    assert.deepEqual(await readCodes(turn(picture), { thorough: true }), expected, bcid + ' turned');
    assert.deepEqual(await readCodes(invert(picture), { thorough: true }), expected, bcid + ' white on black');
  }
  assert.deepEqual(await readCodes(paint([[1, 1, 1], [1, 1, 1]], 20), { thorough: true }), []);
});

test('what the user has stored is deleted only after a question, in every list of the page and the widgets', async () => {
  const source = (name) => readFile(new URL(`../../src/${name}.js`, import.meta.url), 'utf8'), wrong = [];
  // An entry leaves a list of a widget only through withoutEntry(). A card that moves to another column is not gone.
  const lines = (await source('widgets')).split('\n');
  const uses = lines.flatMap((line, i) => /withoutEntry\(/.test(line) && !/function withoutEntry|withoutEntry\(stored\[column\]/.test(line) ? [i] : []);
  assert.ok(uses.length >= 7, `only ${uses.length} lists found`);
  for (const i of uses) if (!lines.slice(i - 3, i + 1).some((line) => line.includes('mayDelete('))) wrong.push(`src/widgets.js:${i + 1}`);
  // A rule for the watched folder is a setting of two fields, and files that are left over belong to nothing any more.
  const allowed = ['delete-watch-rule', 'delete-leftover-files'];
  for (const [name, wanted] of [['main', 12], ['your-files', 2]]) {
    const cases = (await source(name)).split(/(?=\n {4}case ')/).filter((part) => /^\n {4}case '(?:[a-z]+-)?(?:delete|clear|erase)/.test(part));
    assert.ok(cases.length >= wanted, `only ${cases.length} actions found in src/${name}.js`);
    for (const part of cases) { const id = /case '([^']+)'/.exec(part)[1]; if (!allowed.includes(id) && !/confirm\(|eraseData|clearHistory/.test(part)) wrong.push(`src/${name}.js: ${id}`); }
  }
  const page = await source('recipes-page'), at = page.indexOf('dataset.recipeDelete');
  assert.ok(at > 0);
  if (!page.slice(at, at + 200).includes('confirm(')) wrong.push('src/recipes-page.js: data-recipe-delete');
  assert.deepEqual(wrong, []);
});
