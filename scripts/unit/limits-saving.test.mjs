// What a Studio leaves in localStorage when its page closes in Safari, and files that another tab still needs.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { test } from 'node:test';

// Several pages of one browser. Everything that a page starts belongs to it, and stops when it is `gone`: from 'pagehide' on
// its database writes are dropped, as in Safari, and a moment later the whole page.
const pages = new AsyncLocalStorage(), here = () => pages.getStore();
let room = Infinity;
const textStorage = (values, isShared) => Object.defineProperties(values, {
  getItem: { value: (key) => (Object.hasOwn(values, key) ? values[key] : null) },
  setItem: { value: (key, value) => {
    if (here()?.gone) return;
    if (isShared && Object.entries(values).reduce((sum, [name, text]) => sum + (name === key ? 0 : name.length + text.length), key.length + String(value).length) > room) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    values[key] = String(value);
  } },
  removeItem: { value: (key) => { if (!here()?.gone) delete values[key]; } },
});
const stored = (globalThis.localStorage = textStorage({}, true));
const sessions = textStorage({});
Object.defineProperty(globalThis, 'sessionStorage', { get: () => here()?.session || sessions });
const channels = new Set();
globalThis.BroadcastChannel = class {
  constructor(name) { this.name = name; this.page = here(); channels.add(this); }
  postMessage(data) { for (const other of channels) if (other !== this && other.name === this.name) setTimeout(() => { if (!other.page?.gone && !other.page?.still) pages.run(other.page, () => other.onmessage?.({ data })); }); }
  addEventListener() {}
};
const files = new Map();
globalThis.IDBKeyRange = { bound: (lower, upper, isOpen) => ({ has: (key) => (isOpen ? key > lower : key >= lower) && key <= upper }) };
const matches = (key) => [...files.keys()].filter((name) => (key?.has ? key.has(name) : name === key)).sort();
const actions = {
  put: (value, key) => { files.set(key, value); }, get: (key) => files.get(key), getAllKeys: () => [...files.keys()].sort(),
  add: (value, key) => { if (files.has(key)) throw Object.assign(new Error('there'), { name: 'ConstraintError' }); files.set(key, value); },
  getAll: (range) => matches(range).map((key) => files.get(key)), delete: (key) => { matches(key).forEach((name) => files.delete(name)); },
};
globalThis.indexedDB = {
  open() {
    const request = {}, transaction = () => {
      const own = new EventTarget(), page = here(), steps = [];
      const finish = (type) => { own['on' + type]?.(); own.dispatchEvent(new Event(type)); };
      let ended = false;
      own.abort = () => { ended = true; finish('abort'); };
      const store = { transaction: own, openCursor() {
        const step = {}, entries = [...files], next = () => { const [entry] = entries.splice(0, 1); step.result = entry ? { key: entry[0], value: entry[1], continue: () => setTimeout(next) } : null; step.onsuccess(); };
        ended = true;
        setTimeout(next);
        return step;
      } };
      for (const [name, run] of Object.entries(actions)) store[name] = (...values) => { const step = { readyState: 'pending' }; steps.push({ step, run: () => run(...values) }); return step; };
      setTimeout(() => {
        const before = new Map(files);
        if (ended || page?.closing) return;
        for (const { step, run } of steps) {
          step.readyState = 'done';
          try { step.result = run(); } catch (error) { step.error = own.error = error; files.clear(); before.forEach((value, key) => files.set(key, value)); finish('abort'); return; }
          step.onsuccess?.();
        }
        if (!ended) finish('complete'); else { files.clear(); before.forEach((value, key) => files.set(key, value)); }
      });
      return Object.assign(own, { objectStore: () => store });
    };
    request.result = { transaction, close() {} };
    setTimeout(() => request.onsuccess());
    return request;
  },
};
Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true }); // plain HTTP: no private file storage, no Web Locks
globalThis.GestureEvent = class {};
globalThis.addEventListener = (type, run) => { const page = here(); if (page) (page.listeners[type] ||= []).push(run); };
const node = () => ({ isConnected: true, dataset: {}, setAttribute() {}, append() {}, after() {}, replaceChildren(...children) { this.children = children; }, addEventListener() {}, contains: () => false, querySelector: () => null, querySelectorAll: () => [] });
globalThis.document = { visibilityState: 'visible', addEventListener() {}, createElement: node };

const { withChanges } = await import('../../src/shared/studio-files.js');
const wait = (time = 20) => new Promise((resolve) => setTimeout(resolve, time));
const until = async (done) => { for (let tries = 0; tries < 200 && !done(); tries++) await wait(10); assert.ok(done()); };
const left = () => Object.keys(stored).filter((key) => key.startsWith('localkit-leaving:'));
const clear = () => { room = Infinity; files.clear(); channels.clear(); for (const key of Object.keys(stored)) delete stored[key]; };
const clips = () => [...files.keys()].filter((name) => /-item-[a-z0-9]+$/.test(name));
const { add } = actions;
let count = 0;
// Opens the Studio in a page of its own. An item is { name, source }. `bytes` are what the page can read at once. With `held`, the
// Studio reads its files only when that has ended, and its caption can be changed meanwhile.
async function openPage(session = textStorage({}), held = null) {
  const page = { listeners: {}, session, items: [], said: [], number: ++count, caption: '' }, inputs = [];
  const how = (source) => ({ size: source.bytes ? source.bytes.length : 0, onDisk: source.bytes ? 0 : source.size, blob: async () => { if (page.slow) await wait(3000); return source.bytes ? new Blob([source.bytes], { type: 'x/y' }) : source; }, now: () => ({ type: 'x/y', data: source.bytes || source }) });
  page.run = (act) => pages.run(page, act);
  await page.run(async () => {
    page.app = await import('../../src/autosave.js?page=' + count);
    await page.app.prepareAutosave('autosave-video');
    page.saver = page.app.makeAutosaver('autosave-video', {
      host: Object.assign(node(), { addEventListener: (type, run) => { if (type === 'input') inputs.push(run); } }), say: (text) => page.said.push(text), title: (state) => state.clips?.map((item) => item.name).join() || '',
      capture: (file, isRestoring) => (page.items.length || isRestoring ? { clips: page.items.map(({ name, source }) => ({ name, fileId: file('item', source, how(source)) })), ...(page.caption && { caption: page.caption }) } : null),
      async restore(state, own) {
        page.caption = state.caption || '';
        await held;
        const found = [];
        for (const { name, fileId: file } of state.clips) { const source = await own.file(file); if (source) own.link(source, file); found.push({ name, source }); }
        page.items.unshift(...found);
      },
    });
    page.restored = page.saver.restore();
    if (!held) await page.restored;
  });
  page.edit = (act) => page.run(() => { act(); inputs.forEach((run) => run()); });
  page.close = async () => { page.closing = true; page.run(() => page.listeners.pagehide.forEach((run) => run({}))); page.gone = true; await wait(); };
  // Ended by force, or without power: no event reaches it.
  page.kill = () => { page.closing = page.gone = true; };
  return page;
}
const names = (page) => page.items.map((item) => item.name);
const everyByte = Uint8Array.from({ length: 70000 }, (_, i) => (i * 7 + (i >> 8)) & 255);

test('Safari: a file and a text of the moment in which the page closes are there at the next visit', async () => {
  clear();
  const first = await openPage();
  first.slow = true;
  first.items.push({ name: 'Příliš “žluťoučký” \u{1f600}\n名前', source: { bytes: everyByte } }, { name: 'empty', source: { bytes: new Uint8Array() } });
  first.run(() => first.saver.schedule());
  await first.close();
  assert.deepEqual([left(), clips()], [['localkit-leaving:main:video'], []]);
  // One character for each byte, so that Safari does not count two.
  assert.ok(/^[\0-\xff]*$/.test(stored[left()[0]]));
  const next = await openPage();
  assert.deepEqual(names(next), ['Příliš “žluťoučký” \u{1f600}\n名前', 'empty']);
  assert.deepEqual(new Uint8Array(await next.items[0].source.arrayBuffer()), everyByte);
  assert.deepEqual([next.items[0].source.type, next.items[1].source.size, left()], ['x/y', 0, []]);
  next.kill();
});

test('Safari: the newest of what a page has left counts, and a second close does not lose the files of the first', async () => {
  clear();
  let page = await openPage();
  page.slow = true;
  page.items.push({ name: 'one', source: { bytes: everyByte } });
  page.run(() => page.saver.schedule());
  // By now the database has it. Only the last name is missing there.
  await until(() => files.has('main:autosave:video-leaving'));
  await wait();
  page.items[0].name = 'two';
  await page.close();
  assert.ok(stored['localkit-leaving:main:video'].length < 1000);
  page = await openPage();
  assert.deepEqual([names(page), page.items[0].source.size, left()], [['two'], everyByte.length, []]);
  page.kill();
});

test('what is changed while the files of a project are still being read is stored with the rest when the page closes', async () => {
  clear();
  const never = new Promise(() => {}), text = () => stored['localkit:autosave-video'];
  let page = await openPage();
  page.items.push({ name: 'one', source: { bytes: everyByte } });
  page.caption = 'first';
  await page.run(() => page.saver.flush());
  await page.close();
  const before = text();
  // A page without a change leaves the project as it is.
  page = await openPage(textStorage({}), never);
  page.edit(() => {});
  await page.close();
  assert.deepEqual([text(), left()], [before, []]);
  page = await openPage(textStorage({}), never);
  page.edit(() => { page.caption = 'second'; });
  page.edit(() => { page.items.push({ name: 'two', source: { bytes: everyByte.slice(0, 100) } }); });
  await page.close();
  page = await openPage();
  assert.deepEqual([names(page), page.caption, page.items.map((item) => item.source.size), left()], [['one', 'two'], 'second', [70000, 100], []]);
  page.kill();
});

test('a tab that is hidden while it reads the files of a project deletes none of them, and goes on with the change', async () => {
  clear();
  let page = await openPage(), goOn;
  page.items.push({ name: 'one', source: { bytes: everyByte } });
  await page.run(() => page.saver.flush());
  await page.close();
  page = await openPage(textStorage({}), new Promise((resolve) => { goOn = resolve; }));
  page.edit(() => { page.caption = 'new'; });
  page.run(() => { page.app.discardAutosaves('no such key'); page.listeners.beforeunload.forEach((run) => run({ preventDefault() {} })); });
  await page.run(() => page.saver.flush());
  assert.equal(JSON.parse(stored['localkit:autosave-video']).caption, 'new');
  assert.equal(clips().length, 1);
  goOn();
  await page.restored;
  await page.run(() => page.saver.flush());
  assert.deepEqual([names(page), page.items[0].source.size, clips().length], [['one'], 70000, 1]);
  await page.close();
  page = await openPage();
  assert.deepEqual([names(page), page.caption], [['one'], 'new']);
  page.kill();
});

test('a project that is still being read keeps what is stored, except for what the user has changed', () => {
  const stored = { state: { caption: 'old', color: 'red', texts: [{ str: 'a' }] }, clips: [{ id: 1 }, { id: 2 }], selected: 1, logo: { id: 'x' }, extra: null };
  const begun = { state: { caption: 'old', color: 'red', texts: [{ str: 'a' }] }, clips: [], selected: -1 };
  assert.equal(withChanges(stored, begun, structuredClone(begun)), stored);
  assert.deepEqual(withChanges(stored, begun, { ...begun, state: { ...begun.state, caption: 'new' } }), { ...stored, state: { ...stored.state, caption: 'new' } });
  assert.deepEqual(withChanges(stored, begun, { ...begun, clips: [{ id: 3 }], selected: 0 }), { ...stored, clips: [{ id: 1 }, { id: 2 }, { id: 3 }], selected: 0 });
  assert.deepEqual(withChanges(stored, begun, { ...begun, state: { ...begun.state, texts: [] }, logo: { id: 'y', name: 'n' } }), { ...stored, state: { ...stored.state, texts: [] }, logo: { id: 'y', name: 'n' } });
  assert.deepEqual(withChanges({ clips: undefined, list: 'broken' }, { list: [] }, { list: [1], clips: [2] }), { clips: [2], list: [1] });
});

test('a full localStorage keeps what it holds, and the browser asks before the page closes', async () => {
  clear();
  let page = await openPage();
  page.items.push({ name: 'stored', source: { bytes: everyByte } });
  await page.run(() => page.saver.flush());
  const before = stored['localkit:autosave-video'];
  room = 20000;
  page.slow = true;
  page.items.push({ name: 'new', source: { bytes: everyByte.slice(1) } });
  assert.ok(page.run(() => [page.listeners.beforeunload[0]].map((run) => { let asked = false; run({ preventDefault() { asked = true; } }); return asked; })[0]), 'the browser should ask');
  await page.close();
  assert.deepEqual([left(), stored['localkit:autosave-video']], [[], before]);
  room = Infinity;
  page = await openPage();
  assert.deepEqual(names(page), ['stored']);
  page.kill();
});

test('what a page has left stays when there is no room for its files, and comes back when there is', async () => {
  clear();
  let page = await openPage();
  page.slow = true;
  page.items.push({ name: 'left', source: { bytes: everyByte } });
  await page.close();
  const { put } = actions, full = (value, key) => { if (/-item-/.test(key)) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); put(value, key); };
  actions.put = actions.add = full;
  try {
    page = await openPage();
    assert.deepEqual([names(page), left().length], [[], 1]);
    assert.match(page.said.at(-1), /^There is no room to bring back/);
    // Work goes on in another slot meanwhile.
    page.items.push({ name: 'meanwhile', source: { bytes: new Uint8Array(3) } });
    page.run(() => page.saver.schedule());
    await page.close();
    assert.deepEqual(left().sort(), ['localkit-leaving:main:video', 'localkit-leaving:main:video2']);
  } finally { Object.assign(actions, { put, add }); }
  page = await openPage();
  assert.deepEqual([names(page), left()], [['meanwhile'], []]);
  assert.equal(JSON.parse(stored['localkit:autosave-video']).projectTitle, 'left');
  page.kill();
});

test('erasing also removes what a closing page has left', async () => {
  clear();
  const page = await openPage();
  page.slow = true;
  page.items.push({ name: 'secret', source: { bytes: everyByte } });
  await page.close();
  const { clearPreferences, deleteFiles } = await import('../../src/storage.js');
  stored['localkit-leaving:work:video'] = 'other profile';
  assert.deepEqual(await deleteFiles({ profile: 'main', kind: 'autosave', start: 'video2-' }), []);
  assert.equal(left().length, 2);
  clearPreferences('main');
  assert.deepEqual(left(), ['localkit-leaving:work:video']);
  clearPreferences(null);
  assert.deepEqual(left(), []);
});

test('a file that another tab holds is hidden until that tab has closed', async () => {
  clear();
  const first = await openPage();
  first.items.push({ name: 'one', source: { bytes: everyByte } }, { name: 'two', source: { bytes: everyByte } });
  await first.run(() => first.saver.flush());
  first.still = true;
  const second = await openPage();
  assert.deepEqual(names(second), ['one', 'two']);
  second.items.shift();
  await second.run(() => second.saver.flush());
  const { storedFiles } = await import('../../src/storage.js');
  assert.equal((await storedFiles({ kind: 'autosave' })).length, 1);
  assert.equal(clips().length, 2);
  assert.ok(stored['localkit-deleted']);
  // Erasing asks who is still there. The first one stands still, so its file goes only now.
  await first.close();
  await second.run(() => second.app.releaseFiles());
  assert.deepEqual([clips().length, stored['localkit-deleted']], [1, undefined]);
  second.kill();
});

test('a computer that lost power leaves no hidden files for ever, and files made after it are deleted at once', async () => {
  clear();
  const first = await openPage();
  first.items.push({ name: 'one', source: { bytes: everyByte } }, { name: 'two', source: { bytes: everyByte } });
  await first.run(() => first.saver.flush());
  first.kill();
  await wait();
  const next = await openPage();
  next.items.shift();
  next.items.push({ name: 'three', source: { bytes: everyByte } });
  await next.run(() => next.saver.flush());
  assert.equal(clips().length, 3); // 'one' may still be needed by a tab that stands still
  next.items.pop();
  await next.run(() => next.saver.flush());
  assert.equal(clips().length, 2);
  await next.run(() => next.app.releaseFiles());
  assert.equal(clips().length, 2);
  for (const key of Object.keys(stored)) if (key.startsWith('localkit-held:') && Number(stored[key]) <= Date.now()) stored[key] = String(Number(stored[key]) - 8 * 24 * 3600 * 1000);
  await next.run(() => next.app.releaseFiles());
  assert.deepEqual([clips().length, stored['localkit-deleted']], [1, undefined]);
  next.kill();
});

test('a late state of a tab that was busy becomes an earlier project, and the open one stays', async () => {
  clear();
  const first = await openPage();
  first.items.push({ name: 'old', source: { bytes: everyByte } });
  await first.run(() => first.saver.flush());
  first.still = true;
  first.slow = true;
  const second = await openPage();
  assert.deepEqual(names(second), ['old']);
  first.items[0].name = 'last words';
  first.items.push({ name: 'new', source: { bytes: everyByte.slice(9) } });
  // As in Firefox under load: it closes only after the other one has opened its project.
  const mark = stored['localkit-open:main:video'], own = first.session['localkit-studios'];
  assert.notEqual(mark, own);
  stored['localkit-open:main:video'] = own;
  await first.close();
  stored['localkit-open:main:video'] = mark;
  assert.equal(left().length, 1);
  await second.run(() => second.app.finishAutosaves());
  assert.deepEqual([names(second), left()], [['old'], []]);
  const late = JSON.parse(stored['localkit:autosave-video2']);
  assert.deepEqual(late.clips.map(({ name }) => name), ['last words', 'new']);
  for (const { fileId: file } of late.clips) assert.ok(file.startsWith('video2-') && files.has('main:autosave:' + file));
  assert.match(second.said.at(-1), /newer changes/);
  second.kill();
});

const titles = () => Object.keys(stored).filter((key) => key.startsWith('localkit:autosave-')).sort().map((key) => JSON.parse(stored[key]).projectTitle);
const isHandedOver = () => files.get('main:autosave:video-leaving')?.files.length === 1;

test('what was undone a moment after it was handed over does not come back at the next visit', async () => {
  clear();
  let page = await openPage();
  page.items.push({ name: 'stays', source: { bytes: everyByte } });
  await page.run(() => page.saver.flush());
  page.slow = true;
  page.items.push({ name: 'undone', source: { bytes: everyByte.slice(5) } });
  page.run(() => page.saver.schedule());
  await until(isHandedOver);
  await wait();
  page.items.pop();
  await page.close();
  page = await openPage();
  assert.deepEqual(names(page), ['stays']);
  // The same for a tab that stays open for longer
  page.slow = true;
  page.items.push({ name: 'undone', source: { bytes: everyByte.slice(5) } });
  page.run(() => page.saver.schedule());
  await until(isHandedOver);
  await wait();
  page.items.pop();
  await page.run(() => page.saver.flush());
  page.kill();
  page = await openPage();
  assert.deepEqual(names(page), ['stays']);
  page.kill();
});

test('a tab that was busy and leaves two states becomes one earlier project, also when several look at once', async () => {
  clear();
  const first = await openPage();
  first.items.push({ name: 'old', source: { bytes: everyByte } });
  await first.run(() => first.saver.flush());
  first.still = first.slow = true;
  const second = await openPage(), mark = stored['localkit-open:main:video'];
  stored['localkit-open:main:video'] = first.session['localkit-studios'];
  first.items.push({ name: 'new', source: { bytes: everyByte.slice(9) } });
  first.run(() => first.saver.schedule());
  await until(isHandedOver);
  await wait();
  first.items[0].name = 'last words';
  await first.close();
  stored['localkit-open:main:video'] = mark;
  assert.equal(left().length, 1);
  await Promise.all([1, 2, 3].map(() => second.run(() => second.app.finishAutosaves())));
  assert.deepEqual([titles(), left()], [['old', 'last words,new'], []]);
  second.kill();
});

test('any page of LocalKit takes over what a closed tab has left in localStorage, and a tab from the memory of the browser knows its own state', async () => {
  clear();
  const first = await openPage();
  first.items.push({ name: 'one', source: { bytes: everyByte } });
  first.closing = true;
  first.run(() => first.listeners.pagehide.forEach((run) => run({ persisted: true })));
  assert.equal(left().length, 1);
  // This page shows no Studio.
  const other = { listeners: {}, session: textStorage({}), number: ++count };
  await pages.run(other, () => import('../../src/autosave.js?page=' + count));
  await until(() => !left().length);
  assert.deepEqual([titles(), clips().length], [['one'], 1]);
  first.closing = false;
  first.run(() => first.listeners.pageshow.forEach((run) => run({ persisted: true })));
  first.items[0].name = 'renamed';
  await first.run(() => first.saver.flush());
  assert.deepEqual([titles(), clips().length, first.said], [['renamed'], 1, []]);
  other.gone = other.closing = true;
  first.kill();
});

test('a full storage gives up the files that wait for a tab which does not answer', async () => {
  clear();
  const first = await openPage();
  first.items.push({ name: 'one', source: { bytes: everyByte } }, { name: 'two', source: { bytes: everyByte } });
  await first.run(() => first.saver.flush());
  first.kill();
  const next = await openPage(), put = actions.put;
  next.items.shift();
  await next.run(() => next.saver.flush());
  assert.deepEqual([clips().length, Boolean(stored['localkit-deleted'])], [2, true]);
  actions.put = actions.add = (value, key) => { if (/-item-[a-z0-9]+$/.test(key) && clips().length >= 2) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); (files.has(key) ? put : add)(value, key); };
  try {
    next.items.push({ name: 'three', source: { bytes: everyByte } });
    await next.run(() => next.saver.flush());
  } finally { Object.assign(actions, { put, add }); }
  assert.deepEqual([titles(), clips().length, stored['localkit-deleted']], [['two,three'], 2, undefined]);
  next.kill();
});
