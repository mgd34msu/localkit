import assert from 'node:assert/strict';
import { test } from 'node:test';

// Stand-ins for the browser objects that src/autosave.js and src/storage.js use. `events` is what happens in storage.
const events = [];
const textStorage = (values, note = () => {}) => Object.defineProperties(values, {
  getItem: { value: (key) => (Object.hasOwn(values, key) ? values[key] : null) },
  setItem: { value: (key, value) => { values[key] = String(value); note(key, String(value)); } },
  removeItem: { value: (key) => { delete values[key]; } },
});
const files = new Map();
const names = () => [...files.keys()].map((name) => decodeURIComponent(name).replace('main:autosave:', '')).sort();
const stored = textStorage({}, (key, text) => {
  if (!key.includes('autosave-')) return;
  events.push('describe ' + key.slice('localkit:autosave-'.length));
  // Whenever a description is stored, every file it names is there.
  for (const [name] of text.matchAll(/\b[a-z]+\d*-item-\w+/g)) assert.ok(names().includes(name), `${name} is missing`);
});
globalThis.localStorage = stored;
globalThis.sessionStorage = textStorage({});
globalThis.BroadcastChannel = undefined;
globalThis.FileSystemFileHandle = class {
  constructor(name) { Object.assign(this, { name, kind: 'file' }); }
  async getFile() { return files.get(this.name); }
  async createWritable() {
    let content;
    return { write: async (file) => { content = file; }, close: async () => { files.set(this.name, content); events.push('file'); }, abort: async () => {} };
  }
};
const directory = {
  async getFileHandle(name, { create } = {}) { if (!create && !files.has(name)) throw new Error('not found'); return new FileSystemFileHandle(name); },
  async removeEntry(name) { files.delete(name); events.push('delete'); },
  async *entries() { for (const name of files.keys()) yield [name, new FileSystemFileHandle(name)]; },
};
Object.defineProperty(globalThis, 'navigator', { value: { storage: { getDirectory: async () => directory } }, configurable: true });
const listeners = {};
const listen = (type, run) => { (listeners[type] ||= []).push(run); };
globalThis.addEventListener = listen;
const node = () => ({ isConnected: true, dataset: {}, setAttribute() {}, append() {}, after() {}, replaceChildren(...children) { this.children = children; }, addEventListener() {}, contains: () => false, querySelector: () => null, querySelectorAll: () => [] });
globalThis.document = { visibilityState: 'visible', addEventListener: listen, createElement: node };

const { makeAutosaver, prepareAutosave, finishAutosaves, stopAutosave, storedAs } = await import('../../src/autosave.js');
const { clearPreferences, setProfile } = await import('../../src/storage.js');

const wait = (time = 20) => new Promise((resolve) => setTimeout(resolve, time));
const description = (slot) => JSON.parse(stored['localkit:autosave-' + slot] || 'null');
// A small Studio: a list of items { name, source }, each with a file. `how` changes how the files are stored.
async function openStudio(slot, how = storedAs) {
  await prepareAutosave('autosave-' + slot);
  const studio = { items: [], said: [], host: node(), sessions: [] };
  studio.saver = makeAutosaver('autosave-' + slot, {
    host: studio.host,
    say: (text) => studio.said.push(text),
    capture: (file) => (studio.items.length ? { items: studio.items.map(({ name, source }) => ({ name, file: file('item', source, how(source)) })) } : null),
    title: (state) => state.items?.map((item) => item.name).join() || '',
    keep: () => studio.keep || [],
    async restore(state, session) {
      studio.sessions.push(session);
      const items = [];
      for (const { name, file } of state.items) {
        const source = await session.file(file);
        if (session.stopped) return;
        session.link(source, file);
        items.push({ name, source });
      }
      studio.items = items;
      studio.said.push('restored');
    },
  });
  await studio.saver.restore();
  studio.add = (name) => studio.items.push({ name, source: new Blob([name]) });
  studio.leave = async () => { studio.saver.close(); await finishAutosaves(); };
  return studio;
}
const clear = () => { for (const key of Object.keys(stored)) delete stored[key]; for (const key of Object.keys(sessionStorage)) delete sessionStorage[key]; files.clear(); events.length = 0; };

test('LK-284 saves run one after another, and the newest state is the last one stored', async () => {
  clear();
  let running = 0, most = 0, time = 60;
  const studio = await openStudio('audio', (source) => ({ ...storedAs(source), blob: async () => { running++; most = Math.max(most, running); await wait(time); running--; return source; } }));
  ['a', 'b', 'c'].forEach(studio.add);
  const first = studio.saver.flush();
  await wait(10);
  studio.items.splice(0, 2);
  time = 1;
  await Promise.all([first, studio.saver.flush()]);
  assert.equal(most, 1);
  assert.deepEqual(description('audio').items.map((item) => item.name), ['c']);
  assert.deepEqual(names(), [description('audio').items[0].file]);
  await studio.leave();
});

test('LK-025 LK-347 the description comes after its files, and content that did not change is not written again', async () => {
  clear();
  const studio = await openStudio('video');
  ['a', 'b'].forEach(studio.add);
  await studio.saver.flush();
  assert.deepEqual(events.splice(0), ['file', 'file', 'describe video']);
  studio.items.reverse();
  studio.items[0].name = 'renamed';
  await studio.saver.flush();
  assert.deepEqual(events.splice(0), ['describe video']);
  await studio.saver.flush();
  assert.deepEqual(events, []);
  await studio.leave();
  const again = await openStudio('video');
  assert.deepEqual(await Promise.all(again.items.map(async ({ name, source }) => name + ':' + (await source.text()))), ['renamed:b', 'a:a']);
  again.items.reverse();
  await again.saver.flush();
  assert.deepEqual(events, ['describe video'], 'also after a restore');
  await again.leave();
});

test('LK-707 LK-285 files that are not used any more are deleted, except what Undo needs, and an emptied project stays empty', async () => {
  clear();
  const studio = await openStudio('gif');
  ['a', 'b', 'c'].forEach(studio.add);
  await studio.saver.flush();
  const [a, b, c] = studio.items;
  studio.items = [a];
  studio.keep = [b.source];
  await studio.saver.flush();
  assert.equal(names().length, 2);
  studio.items = [];
  studio.keep = [];
  await studio.saver.flush();
  assert.deepEqual(names(), []);
  // Undo after the files were deleted.
  studio.items = [c];
  await studio.saver.flush();
  assert.deepEqual(names(), [description('gif').items[0].file]);
  studio.items = [];
  await studio.leave();
  assert.equal(description('gif').projectTitle, '');
  const again = await openStudio('gif');
  assert.deepEqual([again.items, again.said], [[], []]);
  await again.leave();
});

test('LK-023 a project that another tab has replaced goes on under its own name with its own files', async () => {
  clear();
  const studio = await openStudio('image');
  studio.add('mine');
  await studio.saver.flush();
  stored['localkit:autosave-image'] = '{"items":[{"name":"theirs","file":"x"}]}';
  studio.add('second');
  await studio.saver.flush();
  assert.equal(description('image').items[0].name, 'theirs');
  assert.deepEqual(description('image2').items.map((item) => item.name), ['mine', 'second']);
  assert.ok(description('image2').items.every((item) => item.file.startsWith('image2-item-') && names().includes(item.file)));
  assert.match(studio.said.at(-1), /Another tab/);
  await studio.leave();
});

test('LK-023 a project that is open in another tab is left alone', async () => {
  clear();
  const first = await openStudio('text');
  first.add('one');
  await first.saver.flush();
  const second = await openStudio('text');
  assert.deepEqual(second.items, []);
  assert.match(second.said[0], /open in another tab/);
  second.add('two');
  first.add('one more');
  await Promise.all([first.saver.flush(), second.saver.flush()]);
  assert.equal(description('text').projectTitle, 'one,one more');
  assert.equal(description('text2').projectTitle, 'two');
  await first.leave();
  await second.leave();
});

test('LK-037 a project that is replaced stays stored, and the next visit starts with the new one', async () => {
  clear();
  const studio = await openStudio('image');
  studio.add('old');
  // Replaced before the first save has run.
  studio.saver.startNew();
  studio.items = [];
  studio.add('new');
  await studio.saver.flush();
  assert.equal(description('image').projectTitle, 'old');
  assert.ok(names().includes(description('image').items[0].file));
  assert.equal(description('image2').projectTitle, 'new');
  await studio.leave();
  const again = await openStudio('image');
  assert.equal(again.items[0].name, 'new');
  // A new project counts also while nothing is in it.
  again.saver.startNew();
  again.items = [];
  await again.leave();
  const last = await openStudio('image');
  assert.deepEqual(last.items, []);
  await last.leave();
});

test('LK-037 the last five earlier projects stay, and older ones go with their files', async () => {
  clear();
  const studio = await openStudio('image');
  for (const name of ['1', '2', '3', '4', '5', '6', '7']) {
    if (studio.items.length) studio.saver.startNew();
    studio.items = [];
    studio.add(name);
    await studio.saver.flush();
    await wait();
  }
  const titles = Object.keys(stored).filter((key) => key.includes('autosave-')).map((key) => JSON.parse(stored[key]).projectTitle).filter(Boolean).sort();
  assert.deepEqual(titles, ['2', '3', '4', '5', '6', '7']);
  assert.equal(names().length, 6);
  await studio.leave();
});

test('LK-037 a project that cannot be shown stays as it is, and the next edit begins a new one', async () => {
  for (const restore of [() => { throw new Error('no'); }, async () => { await wait(5); throw new Error('no'); }]) {
    clear();
    const old = stored['localkit:autosave-vector'] = '{"savedAt":5,"projectTitle":"old","elements":{}}';
    await prepareAutosave('autosave-vector');
    const said = [];
    let items = [];
    const saver = makeAutosaver('autosave-vector', { host: node(), say: (text) => said.push(text), capture: () => (items.length ? { items } : null), title: () => items.join(), restore });
    await saver.restore();
    assert.match(said.join(), /cannot be shown/);
    items = ['new'];
    await saver.flush();
    assert.equal(stored['localkit:autosave-vector'], old);
    assert.equal(description('vector2').projectTitle, 'new');
    saver.close();
    await finishAutosaves();
  }
});

test('LK-023 marks that a killed browser left are removed also where no project is stored', async () => {
  clear();
  stored['localkit-open:main:text'] = 'killed';
  stored['localkit-open:main:text3'] = 'killed';
  stored['localkit-open:main:image'] = 'other';
  const studio = await openStudio('text');
  await wait(1200);
  assert.deepEqual(Object.keys(stored).filter((key) => key.startsWith('localkit-open:') && key.includes('text')), ['localkit-open:main:text']);
  await studio.leave();
  assert.deepEqual(Object.keys(stored), ['localkit-open:main:image']);
});

test('LK-023 erasing a profile also removes the marks of its open projects', async () => {
  clear();
  for (const key of ['localkit-open:main:text', 'localkit-open:kid:text', 'localkit:theme']) stored[key] = '1';
  clearPreferences();
  assert.deepEqual(Object.keys(stored), ['localkit-open:kid:text']);
  clearPreferences(null);
  assert.deepEqual(Object.keys(stored), []);
});

test('LK-084 LK-493 opening something else stops a restore, and a failed attempt goes back to it', async () => {
  clear();
  const studio = await openStudio('pdf');
  studio.add('old');
  await studio.leave();
  const read = FileSystemFileHandle.prototype.getFile;
  FileSystemFileHandle.prototype.getFile = async function () { await wait(30); return read.call(this); };
  const opening = openStudio('pdf');
  await wait(5);
  const next = await opening.catch((error) => error);
  FileSystemFileHandle.prototype.getFile = read;
  assert.deepEqual(next.said, ['restored']);
  await next.leave();

  await prepareAutosave('autosave-pdf');
  const said = [];
  let items = [];
  const saver = makeAutosaver('autosave-pdf', {
    host: node(), say: (text) => said.push(text), capture: () => (items.length ? { items } : null), title: () => items.join(),
    async restore(state, session) { await wait(20); if (session.stopped) return; items = state.items.map((item) => item.name); said.push('restored'); },
  });
  saver.restore();
  saver.interrupt();
  await saver.flush();
  await wait(40);
  assert.deepEqual([items, said, description('pdf').projectTitle], [[], [], 'old'], 'nothing is restored or saved while something else is opening');
  await saver.resume();
  assert.deepEqual([items, said], [['old'], ['restored']]);
  assert.equal(saver.resume(), undefined);
  saver.close();
  await finishAutosaves();
});

test('LK-286 a save that is still waiting goes into the profile it was made in', async () => {
  clear();
  const studio = await openStudio('data');
  studio.add('of main');
  setProfile('kid');
  await studio.leave();
  assert.deepEqual(Object.keys(stored).filter((key) => key.includes('autosave-')), ['localkit:autosave-data']);
  assert.ok([...files.keys()].every((name) => decodeURIComponent(name).startsWith('main:autosave:data-')));
});

test('LK-287 a Studio that is opened again at once waits for the save of the last visit', async () => {
  clear();
  const studio = await openStudio('social', (source) => ({ ...storedAs(source), blob: async () => { await wait(50); return source; } }));
  studio.add('latest');
  studio.saver.close();
  const again = await openStudio('social');
  assert.deepEqual(again.items.map((item) => item.name), ['latest']);
  await again.leave();
});

test('LK-024 a page that closes stores the description at once when the files are there', async () => {
  clear();
  const studio = await openStudio('vector');
  studio.add('a');
  await studio.saver.flush();
  studio.items[0].name = 'last edit';
  listeners.pagehide.forEach((run) => run());
  assert.equal(description('vector').items[0].name, 'last edit');
  assert.equal(Object.keys(stored).some((key) => key.startsWith('localkit-open:')), false);
  await studio.leave();
});

test('LK-305 a Studio that is told to stop saving stores what was there before and nothing after it', async () => {
  clear();
  const studio = await openStudio('text');
  studio.add('mine');
  const stopping = stopAutosave('autosave-text');
  studio.saver.startNew();
  studio.items = [];
  studio.add('password');
  studio.saver.schedule();
  await stopping;
  await studio.saver.flush();
  listeners.pagehide.forEach((run) => run());
  await studio.leave();
  const written = [...Object.values(stored), ...(await Promise.all([...files.values()].map((file) => file.text())))].join('\n');
  assert.match(written, /mine/);
  assert.doesNotMatch(written, /password/);
  const again = await openStudio('text');
  assert.deepEqual(again.items.map((item) => item.name), ['mine']);
  again.items[0].name = 'renamed';
  await again.leave();
  assert.equal(description('text').items[0].name, 'renamed');
});
