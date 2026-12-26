// Studio projects in several tabs, what a profile backup holds of them, and what stays in memory.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

// Stand-ins for the browser objects that src/autosave.js, src/backup.js and src/storage.js use.
const textStorage = (values) => Object.defineProperties(values, {
  getItem: { value: (key) => (Object.hasOwn(values, key) ? values[key] : null) },
  setItem: { value: (key, value) => { values[key] = String(value); } },
  removeItem: { value: (key) => { delete values[key]; } },
});
const files = new Map();
const names = () => [...files.keys()].map((name) => decodeURIComponent(name)).sort();
const stored = (globalThis.localStorage = textStorage({}));
globalThis.sessionStorage = textStorage({});
// The other tabs: `reply` gets every message of this one. It answers with say().
let reply = () => {};
const channels = [];
globalThis.BroadcastChannel = class {
  constructor(name) { Object.assign(this, { name }); channels.push(this); }
  postMessage(data) { if (this.name === 'localkit-projects') reply(data); }
  addEventListener() {}
};
const say = (data) => channels.find(({ name }) => name === 'localkit-projects').onmessage({ data });
globalThis.FileSystemFileHandle = class {
  constructor(name) { Object.assign(this, { name, kind: 'file' }); }
  async getFile() { return files.get(this.name); }
  async createWritable() { let content; return { write: async (file) => { content = file; }, close: async () => { files.set(this.name, content); }, abort: async () => {} }; }
};
const directory = {
  async getFileHandle(name, { create } = {}) { if (!create && !files.has(name)) throw new Error('not found'); return new FileSystemFileHandle(name); },
  async removeEntry(name) { files.delete(name); },
  async *entries() { for (const name of files.keys()) yield [name, new FileSystemFileHandle(name)]; },
};
Object.defineProperty(globalThis, 'navigator', { value: { storage: { getDirectory: async () => directory } }, configurable: true });
const listeners = {};
globalThis.addEventListener = (type, run) => { (listeners[type] ||= []).push(run); };
const node = () => ({ isConnected: true, dataset: {}, setAttribute() {}, append() {}, after() {}, replaceChildren(...children) { this.children = children; }, addEventListener() {}, contains: () => false, querySelector: () => null, querySelectorAll: () => [] });
globalThis.document = { visibilityState: 'visible', addEventListener() {}, createElement: node };

const { makeAutosaver, prepareAutosave, finishAutosaves, storedAs } = await import('../../src/autosave.js');
const { BACKUP_FILES_LIMIT, createBackup, restoreBackup } = await import('../../src/backup.js');
const { wholeText } = await import('../../src/shared/studio-files.js');
const { changeStored } = await import('../../src/storage.js');

const wait = (time = 20) => new Promise((resolve) => setTimeout(resolve, time));
const description = (slot) => JSON.parse(stored['localkit:autosave-' + slot] || 'null');
async function openStudio(studio) {
  await prepareAutosave('autosave-' + studio);
  const own = { items: [], kept: [], sessions: [] };
  own.saver = makeAutosaver('autosave-' + studio, {
    host: node(),
    capture: (file) => (own.items.length ? { items: own.items.map(({ name, source }) => ({ name, file: file('item', source, storedAs(source)) })) } : null),
    title: (state) => state.items?.map((item) => item.name).join() || '',
    keep: () => own.kept,
    async restore(state, session) {
      own.items = [];
      for (const { name, file } of state.items) {
        const source = await session.file(file);
        if (own.unreadable === name) continue;
        session.link(source, file);
        own.items.push({ name, source });
      }
    },
  });
  await own.saver.restore();
  own.add = (name) => own.items.push({ name, source: new Blob([name]) });
  own.next = async (name) => { own.saver.startNew(); own.items = []; own.add(name); await own.saver.flush(); await wait(5); };
  own.leave = async () => { own.saver.close(); await finishAutosaves(); };
  return own;
}
const clear = () => { reply = () => {}; for (const values of [stored, sessionStorage]) for (const key of Object.keys(values)) delete values[key]; files.clear(); };

test('questions about one open tab at the same time share its answer, and its mark stays', async () => {
  clear();
  stored['localkit-open:main:text'] = 'other';
  stored['localkit:autosave-text'] = '{"savedAt":5,"projectTitle":"theirs"}';
  let waiting = 0, most = 0;
  reply = ({ ask }) => { most = Math.max(most, ++waiting); setTimeout(() => { waiting--; say({ here: ask }); }, 100); };
  const studio = await openStudio('text');
  studio.add('mine');
  await studio.saver.flush();
  // Each of these needs to know, the second while the question of the first is still open.
  studio.saver.restore();
  await wait(50);
  studio.saver.restore();
  await wait(1300);
  assert.equal(stored['localkit-open:main:text'], 'other');
  assert.equal(most, 1);
  await studio.leave();
});

test('a tab that is asked marks its project again when its answer came too late before', async () => {
  clear();
  const studio = await openStudio('text');
  const id = stored['localkit-open:main:text'];
  delete stored['localkit-open:main:text'];
  let answer;
  reply = (data) => { answer = data; };
  say({ ask: id });
  assert.deepEqual([answer, stored['localkit-open:main:text']], [{ here: id }, id]);
  await studio.leave();
});

test('the five earlier projects that stay are those that were open last, not those saved last', async () => {
  clear();
  const first = await openStudio('text');
  first.add('open for long');
  await first.saver.flush();
  await wait(5);
  const second = await openStudio('text');
  for (const name of ['1', '2', '3', '4', '5', '6', '7']) await second.next(name);
  await first.leave();
  await second.next('8');
  await wait();
  const titles = Object.keys(stored).filter((key) => key.includes(':autosave-')).map((key) => JSON.parse(stored[key]).projectTitle).filter(Boolean).sort();
  assert.deepEqual(titles, ['4', '5', '6', '7', '8', 'open for long']);
  await second.leave();
});

test('files that only Undo needed go when the project is opened again, but not a file that could not be read', async () => {
  clear();
  const studio = await openStudio('audio');
  ['a', 'b', 'c'].forEach(studio.add);
  await studio.saver.flush();
  const [removed] = studio.items.splice(0, 1);
  studio.kept = [removed.source];
  await studio.saver.flush();
  assert.equal(names().length, 3);
  const left = { ...stored }, held = new Map(files);
  await studio.leave();
  // The page was closed instead: what it had stored is there again.
  Object.assign(stored, left);
  delete stored['localkit-open:main:audio'];
  for (const key of Object.keys(stored)) if (key.startsWith('localkit-held:')) delete stored[key];
  for (const [name, file] of held) files.set(name, file);
  const again = await openStudio('audio');
  await wait();
  assert.deepEqual([again.items.map(({ name }) => name), names().length], [['b', 'c'], 2]);
  await again.leave();
  const last = { unreadable: 'b' };
  await prepareAutosave('autosave-audio');
  const saver = makeAutosaver('autosave-audio', {
    host: node(), title: () => 'x', capture: (file) => ({ items: (last.items || []).map(({ name, source }) => ({ name, file: file('item', source, storedAs(source)) })) }),
    async restore(state, session) { last.items = []; for (const { name, file } of state.items) if (name !== last.unreadable) { const source = await session.file(file); session.link(source, file); last.items.push({ name, source }); } },
  });
  await saver.restore();
  await wait();
  assert.deepEqual([last.items.length, names().length], [1, 2]);
  saver.close();
  await finishAutosaves();
});

test('a page that closes adds the last change to a long description at once, and the next visit and a backup read it', async () => {
  clear();
  const long = 'n'.repeat(300000), names = (studio) => studio.items.map((item) => item.name.replaceAll('n', '')).join();
  let studio = await openStudio('text');
  ['a' + long, 'b'].forEach(studio.add);
  await studio.saver.flush();
  const { inFile } = description('text');
  for (const [edit, expected] of [
    [() => { studio.items[1].name = '“\u{1f600}” b'; }, 'a,“\u{1f600}” b'],
    [() => { studio.items[1].name = '“\u{1f601}”\n'; }, 'a,“\u{1f601}”\n'],
    [() => { studio.items.pop(); }, 'a'],
  ]) {
    edit();
    listeners.pagehide.forEach((run) => run());
    const now = description('text');
    assert.ok(now.change && now.inFile === inFile && stored['localkit:autosave-text'].length < 1000);
    const { profile, left } = await createBackup();
    assert.deepEqual([profile.files.length, left.projects], [1, []]);
    const text = JSON.parse(wholeText(JSON.parse(profile['localkit:autosave-text']), Buffer.from(profile.files[0].data, 'base64').toString()));
    assert.equal(names(text), expected);
  }
  // The next edit goes into a file again.
  studio.items[0].name += '!';
  await studio.saver.flush();
  assert.ok(!description('text').change && description('text').inFile !== inFile);
  assert.equal(files.size, 2);
  await studio.leave();
  // Right after a visit has begun, the change is one to the file of the last visit.
  studio = await openStudio('text');
  studio.items[0].name = 'FIRST ' + studio.items[0].name;
  listeners.pagehide.forEach((run) => run());
  assert.ok(description('text').change);
  await studio.leave();
  studio = await openStudio('text');
  assert.equal(names(studio), 'FIRST a!');
  await studio.leave();
});

test('a description that was long, then short and then long again is whole at the next visit', async () => {
  const long = 'n'.repeat(300000), hide = () => listeners.pagehide.forEach((run) => run());
  for (const between of [hide, () => {}]) {
    clear();
    let studio = await openStudio('text');
    studio.add('a' + long);
    await studio.saver.flush();
    // A page that is hidden stores a short description at once. The next save deletes the file of the long one.
    studio.items[0].name = 'short';
    hide();
    await studio.saver.flush();
    assert.deepEqual([description('text').inFile, names().filter((name) => name.includes('-state-'))], [undefined, []]);
    studio.items[0].name = 'b' + long;
    between();
    await studio.leave();
    studio = await openStudio('text');
    assert.equal(studio.items[0]?.name, 'b' + long);
    await studio.leave();
  }
});

test('a long title of a project ends with a whole character', async () => {
  clear();
  const studio = await openStudio('text'), family = '\u{1f469}\u200d\u{1f469}\u200d\u{1f467}';
  studio.add('x'.repeat(59) + family + ' and more');
  await studio.saver.flush();
  assert.equal(description('text').projectTitle, 'x'.repeat(59) + family);
  await studio.leave();
});

// A stored file that only says how large it is.
const large = (size) => ({ size, type: 'image/png', lastModified: 1, arrayBuffer: async () => new ArrayBuffer(3), slice: () => new Blob(['x']) });
const put = (id, size, kind = 'autosave') => files.set(encodeURIComponent(`main:${kind}:${id}`), large(size));

test('a full backup holds the last project of each Studio and Your Files before earlier projects, and names all that are missing', async () => {
  clear();
  const image = (savedAt, projectTitle, file) => JSON.stringify({ savedAt, projectTitle, doc: { w: 1, h: 1 }, layers: [{ id: 1, file }] });
  // The order of the keys is that of localStorage.
  for (const [slot, time, title] of [['image', 10, 'oldest'], ['image2', 20, 'older'], ['image3', 30, 'open']]) {
    stored['localkit:autosave-' + slot] = image(time, title, `${slot}-layer-abcdefghij`);
    put(`${slot}-layer-abcdefghij`, 22e6);
    // What only Undo needs is not worth the room.
    put(`${slot}-layer-undoundoundo`, 22e6);
  }
  stored['localkit:your-files'] = JSON.stringify([{ id: '1', name: 'result.bin', size: 25e6, time: 1, blobId: 'main:library:1' }]);
  put('1', 25e6, 'library');
  const { profile, left } = await createBackup();
  assert.ok(BACKUP_FILES_LIMIT > 47e6 && BACKUP_FILES_LIMIT < 66e6);
  assert.deepEqual(profile.files.map(({ name }) => name), ['main:autosave:image3-layer-abcdefghij', 'main:library:1']);
  assert.deepEqual(left, { files: 0, projects: [{ slot: 'image2', profile: 'main', title: 'older' }, { slot: 'image', profile: 'main', title: 'oldest' }], pictures: [] });
  assert.ok(!('localkit:autosave-image' in profile) && 'localkit:autosave-image3' in profile);
});

test('a project is complete without files when it names none, also in a backup of version 1.1.0', async () => {
  const states = {
    image: { doc: { w: 9, h: 9 }, activeId: 1, layers: [{ id: 1, name: 'Text: Caption', kind: 'text', text: { str: 'Caption' } }] },
    audio: { tracks: [], selected: -1 }, video: { clips: [], fields: {} }, gif: { delays: [] }, social: { state: { texts: [] }, hasSubject: false },
    text: { text: 'image-layer-0' }, data: { sheets: [], activeSheet: 0 }, vector: { elements: [], board: {} }, document: { docTitle: 'Invoice' },
  };
  clear();
  for (const [studio, state] of Object.entries(states)) stored['localkit:autosave-' + studio] = JSON.stringify(state);
  const before = { ...stored }, { profile, left } = await createBackup();
  assert.deepEqual([profile, left], [before, { files: 0, projects: [], pictures: [] }]);
  clear();
  assert.deepEqual(await restoreBackup(profile), { missing: 0, projects: [], pictures: [], tooMany: 0 });
  assert.deepEqual({ ...stored }, before);
});

test('version 1.1.0 named files by their place: such a project goes into a backup with them, and without them it is named', async () => {
  const states = {
    image: [{ doc: {}, layers: [{ hasCanvas: true }, { text: {} }] }, ['image-layer-0']], pdf: [{ order: [{ src: 0 }], annotations: [{ images: [{ blob: 'pdf-stamp-0-0' }], scribble: 'pdf-scribble-0' }] }, ['pdf-src', 'pdf-stamp-0-0', 'pdf-scribble-0']],
    audio: [{ tracks: [{}, {}] }, ['audio-track-0', 'audio-track-1']], video: [{ clips: [{}], subName: 'a.srt' }, ['video-clip-0', 'video-subs']],
    gif: [{ delays: [10, 10] }, ['gif-frame-0', 'gif-frame-1']], social: [{ state: { texts: [], subjectName: 'a' }, hasSubject: true }, ['social-subject']],
  };
  clear();
  for (const [studio, [state, ids]] of Object.entries(states)) { stored['localkit:autosave-' + studio] = JSON.stringify(state); ids.forEach((id) => put(id, 5)); }
  const { profile, left } = await createBackup(), all = names();
  assert.deepEqual([profile.files.map(({ name }) => name).sort(), left.projects, left.pictures], [all, [], []]);
  const { files: _, ...old } = profile;
  clear();
  const result = await restoreBackup(old);
  assert.deepEqual([result.projects.map(({ slot }) => slot).sort(), result.pictures.map(({ slot }) => slot).sort()], [['audio', 'gif', 'pdf', 'video'], ['image', 'social']]);
  // The text layers of the image are there. The Studio says that the picture is not.
  assert.deepEqual(Object.keys(stored).sort(), ['localkit:autosave-image', 'localkit:autosave-social']);
});

test('importing a document keeps its logo when the backup has none and this browser still does', async () => {
  clear();
  const logo = { id: 'document-logo-abcdefghij', name: 'logo.png', type: 'image/png' };
  stored['localkit:autosave-document'] = JSON.stringify({ savedAt: 5, projectTitle: 'Invoice', docTitle: 'Invoice', logo });
  put(logo.id, 7);
  const whole = (await createBackup()).profile, without = await createBackup(false);
  assert.deepEqual(whole.files.map(({ name }) => name), ['main:autosave:' + logo.id]);
  assert.deepEqual(without.left.pictures, [{ slot: 'document', profile: 'main', title: 'Invoice' }]);
  put('document-logo-zzzzzzzzzz', 9);
  assert.deepEqual((await restoreBackup(without.profile)).pictures, []);
  assert.deepEqual([names(), description('document').logo], [['main:autosave:' + logo.id], logo], 'the logo stays, a file of the replaced project goes');
  clear();
  assert.deepEqual((await restoreBackup(without.profile)).pictures, [{ slot: 'document', profile: 'main', title: 'Invoice' }]);
  clear();
  assert.deepEqual((await restoreBackup(whole)).pictures, []);
  assert.deepEqual(names(), ['main:autosave:' + logo.id]);
});

test('a change to a stored value is forgotten after a moment, because it can hold a passphrase', async () => {
  clear();
  setFlagsFromString('--expose_gc');
  const collect = runInNewContext('gc');
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  try {
    const hold = () => { const secret = { passphrase: 'correct horse' }; changeStored('vault', null, () => ({ length: secret.passphrase.length })); return new WeakRef(secret); };
    const held = hold();
    assert.deepEqual(JSON.parse(stored['localkit:vault']), { length: 13 });
    await new Promise((resolve) => setImmediate(resolve));
    collect();
    assert.ok(held.deref(), 'another tab can still have dropped it');
    // In steps, because one long one would be a tab that stood still, which waits for the messages of the others first.
    for (let i = 0; i < 51; i++) mock.timers.tick(100);
    await new Promise((resolve) => setImmediate(resolve));
    collect();
    assert.equal(held.deref(), undefined);
  } finally { mock.timers.reset(); }
});
