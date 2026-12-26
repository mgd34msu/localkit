// Damaged values in a profile backup, how an import writes, files stored as bytes, and small shared helpers.
// LOCALKIT_TEST_SERVER tests another server.mjs, for example the one of an older version.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// localStorage with room for so many characters, or as many bytes with `inBytes`, as some browsers count. `gone` collects the keys that were removed, `most` is the most that was used.
const stored = {}, state = { room: Infinity, gone: [], most: 0, refused: null, inBytes: false };
const sizeOf = (text) => text.length * (state.inBytes && /[^\0-\xff]/.test(text) ? 2 : 1);
const used = () => Object.entries(stored).reduce((sum, [key, text]) => sum + sizeOf(key) + sizeOf(text), 0);
globalThis.localStorage = Object.defineProperties(stored, {
  getItem: { value: (key) => (Object.hasOwn(stored, key) ? stored[key] : null) },
  setItem: { configurable: true, value: (key, value) => {
    const now = used() - (Object.hasOwn(stored, key) ? sizeOf(key) + sizeOf(stored[key]) : 0) + sizeOf(key) + sizeOf(String(value));
    if (now > state.room || key === state.refused) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    stored[key] = String(value);
    state.most = Math.max(state.most, now);
  } },
  removeItem: { value: (key) => { if (Object.hasOwn(stored, key)) state.gone.push(key); delete stored[key]; } },
});
globalThis.BroadcastChannel = undefined;
// The database. `refuse(value)` returns the error of a value that it does not take, and `throwsAtOnce` how it says so.
const kept = new Map(), database = { refuse: () => null, throwsAtOnce: false };
globalThis.indexedDB = {
  open() {
    const request = {};
    const store = (transaction) => ({
      transaction,
      put(value, key) {
        const error = database.refuse(value);
        if (error && database.throwsAtOnce) throw error;
        return finish(transaction, () => { if (error) throw error; kept.set(key, structuredClone(value)); });
      },
      get: (key) => finish(transaction, () => kept.get(key)),
      openCursor() {
        const entries = [...kept], request = {}, next = () => setTimeout(() => {
          const entry = entries.shift();
          request.result = entry ? { key: entry[0], value: entry[1], continue: next } : null;
          request.onsuccess();
        });
        next();
        return request;
      },
      delete: (key) => finish(transaction, () => { kept.delete(key); }),
    });
    const finish = (transaction, run) => {
      const own = {};
      setTimeout(() => {
        try { own.result = run(); own.onsuccess?.(); transaction.oncomplete?.(); } catch (error) { own.error = transaction.error = error; transaction.onabort?.(); }
      });
      return own;
    };
    request.result = { close() {}, transaction: () => { const transaction = { error: null, abort() {}, addEventListener() {} }; transaction.objectStore = () => store(transaction); return transaction; } };
    setTimeout(() => request.onsuccess());
    return request;
  },
};
const { createBackup, restoreBackup } = await import('../../src/backup.js');
const { cachedFile, onSaveProblem, openFiles, storedFiles, takesBlobs } = await import('../../src/storage.js');
const { requireFile } = await import('../../src/tools/schema.js');
const { workerJob } = await import('../../src/shared/worker-job.js');
const { droppedFolders } = await import('../../src/shared/folders.js');
const { cannotLoad, loadProblem, ofEngine } = await import('../../src/shared/loading.js');
const { guessPassword } = await import('../../src/shared/password-guesses.js');
const { rateTyped } = await import('../../src/shared/passwords.js');
const fill = (values) => { for (const key of Object.keys(stored)) delete stored[key]; Object.assign(state, { room: Infinity, gone: [], most: 0, refused: null, inBytes: false }); for (const [key, value] of Object.entries(values)) stored['localkit:' + key] = value; };

test('a backup names every damaged value that it leaves out, with its profile', async () => {
  fill({ vault: '{"broken', 'vault-suite-blob': '{"v":1}', snippets: '42', scratchpad: '"fine"', 'p:work:kanban': '[]', 'p:work:autosave-image2': '7', 'draft:json-formatter': '"x"', profiles: '{', favorites: 'null' });
  const { profile, unreadable } = await createBackup();
  assert.deepEqual(Object.keys(profile).sort(), ['localkit:favorites', 'localkit:scratchpad']);
  assert.deepEqual(unreadable.sort(), ['Secure Notes', 'a Studio project (work)', 'a draft', 'snippets', 'the Vault', 'the kanban board (work)']);
  // What can still be read of a value is there, and the rest is named as well.
  fill({ scratchpad: '"fine"', snippets: '[{"name":"a","body":"b"},{"name":"lost"}]', kanban: '{}' });
  const partly = await createBackup();
  assert.deepEqual([JSON.parse(partly.profile['localkit:snippets']), partly.unreadable], [[{ name: 'a', body: 'b' }], ['part of snippets']]);
  fill({ scratchpad: '"fine"', snippets: '[]' });
  assert.deepEqual((await createBackup()).unreadable, []);
  // Everything that LocalKit stores has a name that is not the one in the code.
  const source = readFileSync(new URL('../../src/shared/stored.js', import.meta.url), 'utf8');
  const names = [...source.split('const SHAPES')[1].split('\n};')[0].matchAll(/^  '?([\w:-]+)'?: /gm)].map(([, name]) => name).filter((name) => !['profiles', 'active-profile'].includes(name));
  assert.ok(names.length > 25 && names.includes('widget:whiteboard'));
  fill(Object.fromEntries(names.map((name) => [name, '{'])));
  const all = (await createBackup()).unreadable;
  for (const name of all) assert.doesNotMatch(name, /[“:]|-(blob|spec|draft|history|gallery|known)/, name);
  assert.equal(all.length, names.length - 1, 'two of them are Studio projects');
});

test('an import writes over the old values and never needs more room than before or after', async () => {
  const before = { scratchpad: JSON.stringify('a'.repeat(3000)), snippets: '[]', countdowns: '[]', kanban: '{}' };
  const next = { 'localkit:snippets': JSON.stringify([{ name: 'n', body: 'b'.repeat(2900) }]), 'localkit:scratchpad': '"short"', 'localkit:kanban': '{}' };
  fill(before);
  state.room = used() + 20;
  await restoreBackup(next);
  assert.deepEqual([stored['localkit:snippets'].trimEnd(), stored['localkit:scratchpad'].trimEnd(), state.gone], [next['localkit:snippets'], '"short"', []]);
  // What does not fit leaves everything as it was, and nothing is replaced in between.
  fill(before);
  state.room = used() + 100;
  const held = { ...stored };
  await assert.rejects(restoreBackup({ ...next, 'localkit:budget': '[]', 'localkit:scratchpad': JSON.stringify('c'.repeat(2000)) }), /not have enough space.*Nothing was imported/);
  assert.deepEqual([{ ...stored }, state.gone], [held, []]);
  // When there is no room although it seemed so, what was replaced comes back, marked like an imported text for the other tabs.
  Object.assign(state, { room: Infinity, refused: 'localkit:scratchpad' });
  await assert.rejects(restoreBackup({ ...next, 'localkit:budget': '[]', 'localkit:snippets': '[{"name":"n","body":"b"}]', 'localkit:scratchpad': JSON.stringify('c'.repeat(4000)) }), /not have enough space.*Nothing was imported/);
  assert.deepEqual([Object.fromEntries(Object.entries(stored).map(([key, text]) => [key, text.trimEnd()])), state.gone], [held, ['localkit-room', 'localkit-room', 'localkit:budget']]);
  assert.match(stored['localkit:snippets'], /^\[\]\s+$/);
  assert.equal(stored['localkit:scratchpad'], held['localkit:scratchpad'], 'it was not replaced');
});

test('an import into a full storage goes without the marks for other tabs, and a failed one puts back every value', async () => {
  const keys = Array.from({ length: 10 }, (_, i) => `draft:tool-${i}`), text = (word, length) => JSON.stringify({ input: word + 'x'.repeat(length) });
  const before = Object.fromEntries(keys.map((key, i) => [key, text('mine', i ? 100 : 1500)])), next = Object.fromEntries(keys.map((key, i) => ['localkit:' + key, text('back', i ? 250 : 150)]));
  const bare = () => Object.fromEntries(Object.entries(stored).map(([key, value]) => [key, value.trimEnd()]));
  for (const free of [0, 5, 79, 80, 200]) {
    fill(before);
    state.room = used() + free;
    await restoreBackup(next);
    assert.deepEqual(bare(), next, `${free} characters free`);
    assert.equal(Object.values(stored).filter((value) => /\s$/.test(value)).length, free < 80 ? 0 : 10, `${free} characters free`);
    // The same backup once more, although not one character is free.
    state.room = used();
    await restoreBackup(next);
    assert.deepEqual(bare(), next);
  }
  for (const free of [0, 5, 79, 80, 200]) for (const refused of keys) {
    fill(before);
    const held = { ...stored };
    Object.assign(state, { room: used() + free, refused: null });
    const { setItem } = localStorage;
    // One value is refused when the import writes it, and its old one is taken.
    Object.defineProperty(stored, 'setItem', { configurable: true, value: (key, value) => { if (key === 'localkit:' + refused && value.includes('back')) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); setItem(key, value); } });
    try { await assert.rejects(restoreBackup(next), /not have enough space.*Nothing was imported/); } finally { Object.defineProperty(stored, 'setItem', { configurable: true, value: setItem }); }
    assert.deepEqual(bare(), held, `${refused}, ${free} characters free`);
  }
});

test('an import into a full storage takes what fits and else leaves every value, also with other scripts, one draft or less room meanwhile', async () => {
  const text = (letter, length) => JSON.stringify({ input: letter.repeat(length) }), bare = () => Object.fromEntries(Object.entries(stored).map(([key, value]) => [key, value.trimEnd()]));
  const cases = [
    [['m', 300, 'b', 300]],
    [['m', 1500, 'б', 150], ['д', 1000, 'b', 2400]],
    [['m', 1500, 'б', 150], ['д', 1000, 'b', 2350]],
    [['д', 800, 'b', 1000], ['m', 1000, 'б', 700]],
    [['m', 1500, 'б', 1000], ['д', 400, 'b', 850]],
    [['д', 800, 'b', 1000], ['m', 1000, 'б', 900]],
    [['д', 500, 'b', 900], ['m', 900, 'б', 600], ['д', 300, 'b', 200], ['m', 200, 'б', 250]],
  ];
  const outcomes = new Set();
  for (const inBytes of [false, true]) for (const rows of cases) for (const free of [0, 5, 8, 13, 20, 60]) {
    const before = Object.fromEntries(rows.map(([letter, length], i) => ['draft:tool-' + i, text(letter, length)])), next = Object.fromEntries(rows.map(([, , letter, length], i) => ['localkit:draft:tool-' + i, text(letter, length)]));
    const where = `${JSON.stringify(rows)}, ${free} ${inBytes ? 'bytes' : 'characters'} free`;
    fill(before);
    state.inBytes = inBytes;
    const held = { ...stored }, now = used(), fits = Object.entries(next).reduce((sum, [key, value]) => sum + sizeOf(key) + sizeOf(value), 0) <= now + free;
    outcomes.add(fits);
    state.room = now + free;
    if (fits) await restoreBackup(next); else await assert.rejects(restoreBackup(next), /not have enough space.*Nothing was imported/, where);
    assert.deepEqual(bare(), fits ? next : held, where);
  }
  assert.equal(outcomes.size, 2);
  // Another tab uses the room for the marks while the old values are put back.
  const before = { 'draft:a': text('m', 400), 'draft:b': text('m', 300), 'draft:c': text('m', 200) }, { setItem } = localStorage;
  fill(before);
  const held = { ...stored };
  state.room = used() + 100;
  Object.defineProperty(stored, 'setItem', { configurable: true, value: (key, value) => {
    if (key === 'localkit:draft:c' && value.includes('b')) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    if (key.startsWith('localkit:') && value.includes('mm')) state.room = Object.values(held).join('').length + Object.keys(held).join('').length;
    setItem(key, value);
  } });
  try { await assert.rejects(restoreBackup({ 'localkit:draft:a': text('b', 300), 'localkit:draft:b': text('b', 380), 'localkit:draft:c': text('b', 210) }), /not have enough space.*Nothing was imported/); } finally { Object.defineProperty(stored, 'setItem', { configurable: true, value: setItem }); }
  assert.deepEqual(bare(), held);
});

test('a browser that takes no Blob stores the bytes, and both forms can be read', async () => {
  const messages = [], error = (name) => Object.assign(new Error('BlobURLs are not yet supported.'), { name });
  onSaveProblem((message) => messages.push(message));
  const name = (id, kind = 'autosave') => `main:${kind}:${id}`, put = (id, kind) => cachedFile('put', name(id, kind), new Blob(['content ' + id], { type: 'image/png' }));
  await put('blob'); // as version 1.1.0 stores it
  for (const [id, throwsAtOnce, type] of [['failed', false, 'UnknownError'], ['thrown', true, 'DataCloneError']]) {
    Object.assign(database, { throwsAtOnce, refuse: (value) => (value instanceof Blob ? error(type) : null) });
    await put(id);
    assert.ok(kept.get(name(id)).bytes instanceof ArrayBuffer);
  }
  kept.set('main:autosave:image-leaving', { savedAt: 1, files: [] });
  for (const id of ['blob', 'failed', 'thrown']) {
    const file = await cachedFile('get', name(id));
    assert.deepEqual([await file.text(), file.type], ['content ' + id, 'image/png']);
  }
  assert.deepEqual((await storedFiles()).map(({ id, size }) => [id, size]), [['blob', 12], ['failed', 14], ['thrown', 14]]);
  assert.deepEqual(messages, []);
  // Nothing can be stored: said once for the user's work, and not for the copy of a file that the user has on disk.
  database.refuse = () => error('UnknownError');
  await assert.rejects(put('copy', 'recent'), { name: 'NoFileStorage' });
  assert.deepEqual(messages, []);
  for (const id of ['a', 'b']) await assert.rejects(put(id), { name: 'NoFileStorage' });
  assert.equal(messages.length, 1);
  assert.match(messages[0], /keeps no files here.*Export your work/);
  // A full storage is still called that, and nothing else is tried.
  let tries = 0;
  database.refuse = () => { tries++; return error('QuotaExceededError'); };
  await assert.rejects(put('c'), { name: 'QuotaExceededError' });
  assert.equal(tries, 1);
  database.refuse = () => null;
  await put('c');
  assert.equal(messages.at(-1), '');
  onSaveProblem(() => {});
});

test('a storage that is full at the moment does not count as one that takes no Blob', async () => {
  for (const throwsAtOnce of [false, true]) for (const [name, takes] of [['QuotaExceededError', true], ['UnknownError', false], ['', true]]) {
    Object.assign(database, { throwsAtOnce, refuse: () => (name ? Object.assign(new Error(name), { name }) : null) });
    assert.equal(await takesBlobs(await openFiles()), takes, name);
  }
  Object.assign(database, { throwsAtOnce: false, refuse: () => null });
});

test('a message that cannot be copied ends the worker, its timer and its abort listener', async () => {
  const events = [], signal = { aborted: false, addEventListener: () => events.push('added'), removeEventListener: () => events.push('removed') };
  const worker = { postMessage: (message) => structuredClone(message), terminate: () => events.push('ended') };
  await assert.rejects(workerJob(worker, { run() {} }, { signal, seconds: 60, late: 'late' }), { name: 'DataCloneError' });
  assert.deepEqual(events, ['added', 'removed', 'ended']);
  assert.ok(!process.getActiveResourcesInfo().includes('Timeout'));
});

test('a loose file that cannot be read is listed as unread, and the other dropped files are there', async () => {
  const file = (name, broken) => ({ name, isDirectory: false, file: (done, failed) => (broken ? failed(new Error('no')) : done(new File(['x'], name))) });
  const folder = { name: 'folder', isDirectory: true, createReader() { let children = [file('in.txt'), file('locked.txt', true)]; return { readEntries(done) { done(children); children = []; } }; } };
  const items = [file('bad.txt', true), folder, file('good.txt')].map((entry) => ({ kind: 'file', webkitGetAsEntry: () => entry }));
  const files = await droppedFolders({ items });
  assert.deepEqual(files.map(({ name }) => name), ['in.txt', 'good.txt']);
  assert.deepEqual(files.unread, ['bad.txt', 'folder/locked.txt']);
  assert.equal(files.folders[0].unread, true);
});

test('a missing worker script is recognised in any browser\'s words', () => {
  assert.match(loadProblem(new Error('NetworkError: Failed to load worker script at http://box.lan/ocr/worker.min.js (nsresult = 0x804b000d)')), /^OCR could not be loaded/);
  for (const message of ['NetworkError: A network error occurred.', 'Uncaught NetworkError: A network error occurred.', 'NetworkError: Load failed']) assert.match(loadProblem(message), /^This part of LocalKit could not be loaded/);
  // An error of a script that the user has written comes with its line.
  for (const message of ['Uncaught NetworkError: timeout after 3 tries (line 3)', 'Uncaught NetworkError: Load failed (line 3)', 'Load failed']) assert.equal(loadProblem(message), '');
  assert.equal(loadProblem(new TypeError('NetworkError when attempting to fetch resource.')), '');
});

test('an engine is named in the full and in the slim build, also where the browser does not say which file is missing', async () => {
  const reasonOf = (error) => ofEngine('SQLite', Promise.reject(error)).catch(({ message }) => message);
  let leftOut;
  globalThis.document = { querySelector: () => ({ content: '1', dataset: { leftOut } }) };
  try {
    // The words of Safari, and what src/main.js has made of them.
    for (const message of ['Importing a module script failed.', 'NetworkError: Load failed', cannotLoad()]) assert.equal(await reasonOf(new TypeError(message)), cannotLoad('SQLite'));
    assert.equal(await reasonOf(new Error(cannotLoad(undefined, [], true))), cannotLoad('SQLite', [], true));
    leftOut = 'FFmpeg,SQLite';
    assert.equal(await reasonOf(new TypeError('Importing a module script failed.')), 'SQLite is not included in this slim build of LocalKit, so this does not work here. A full build has it.');
    const other = new Error('Stopped.');
    await assert.rejects(ofEngine('SQLite', Promise.reject(other)), (error) => error === other);
    assert.equal(await ofEngine('SQLite', Promise.resolve(7)), 7);
  } finally { delete globalThis.document; }
});

test('phrases of version 1.1.0 that were changed by hand are rated by their 24 words', async () => {
  for (const [phrase, limit] of Object.entries({ 'Fable-Velvet-Umber-Harbor-48': 30, 'fable-Velvet-Umber-Harbor-48x': 35, 'fable_velvet_umber_harbor_48': 36, 'fableVelvetUmberHarbor48': 30, 'fable-V3lvet-Umber-Harbor-48': 31, 'fable-Velvett-Umber-Harbor-48': 60, 'fable-Velvet-Sofia-Harbor-48': 60 })) {
    const { bits } = await rateTyped(phrase);
    assert.ok(bits >= 25 && bits <= limit, `${phrase}: ${bits} bits`);
  }
  // One or two of the words are words like any other.
  assert.ok((await rateTyped('willow-Tide')).bits > 25);
  const { bits, parts } = await guessPassword('Fable-Velvet-Umber-Harbor-48');
  assert.deepEqual([Math.round(bits), parts.map(({ kind }) => kind)], [28, ['phrase']]);
});

test('every tool asks for its file with the right article', () => {
  const folder = new URL('../../src/tools/', import.meta.url);
  const labels = new Set(readdirSync(folder).filter((name) => name.endsWith('.js')).flatMap((name) => [...readFileSync(new URL(name, folder), 'utf8').matchAll(/requireFile\([^)]*?'([^']+)'\)/g)].map((match) => match[1])));
  assert.ok(labels.size > 30);
  // By sound: "an" for vowels and for names whose first letter is said as "em" or "ar".
  const an = ['archive', 'audio file', 'Avro file', 'email file', 'EPUB file', 'Excel file', 'ICO file', 'image', 'ISO image', 'ODT file', 'mbox file', 'RTF file'];
  for (const label of labels) assert.throws(() => requireFile([], label), { message: `Choose ${an.includes(label) ? 'an' : 'a'} ${label} to continue.` });
  for (const label of an) assert.ok(labels.has(label), label);
});

test('a request without addresses does not count as this machine, also when the system does not list its own', { timeout: 60000 }, async () => {
  const work = mkdtempSync(join(tmpdir(), 'localkit-peer-'));
  const serverFile = resolve(process.env.LOCALKIT_TEST_SERVER || fileURLToPath(new URL('../../server.mjs', import.meta.url)));
  let child;
  try {
    mkdirSync(join(work, 'dist'));
    copyFileSync(serverFile, join(work, 'server.mjs'));
    writeFileSync(join(work, 'dist/index.html'), '<!doctype html><title>LocalKit</title>');
    // The address of the visitor comes from the request, and '-' stands for a connection that is closed by now.
    writeFileSync(join(work, 'before.mjs'), `import http from 'node:http'; import net from 'node:net'; import os from 'node:os'; import { syncBuiltinESMExports } from 'node:module';
      const create = http.createServer;
      http.createServer = (handler) => create((request, response) => {
        const peer = request.headers['x-peer'];
        if (peer) for (const name of ['remoteAddress', 'localAddress']) Object.defineProperty(request.socket, name, { value: peer === '-' ? undefined : name === 'localAddress' ? '10.0.0.1' : peer, configurable: true });
        return handler(request, response);
      });
      os.networkInterfaces = () => { throw new Error('not allowed'); };
      syncBuiltinESMExports();`);
    const port = await new Promise((done) => { const free = createServer().listen(0, '127.0.0.1', () => { const { port } = free.address(); free.close(() => done(port)); }); });
    const { LOCALKIT_PASSWORD, LOCALKIT_PASSWORD_HASH, ...env } = process.env;
    child = spawn(process.execPath, ['--import', join(work, 'before.mjs'), join(work, 'server.mjs')], { env: { ...env, HOST: '127.0.0.1', PORT: port, HTTPS_ENABLED: '0', LOCALKIT_CONTAINER: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise((done, failed) => { child.stdout.on('data', (text) => /listening/.test(text) && done()); child.on('exit', () => failed(new Error('The server did not start.'))); });
    const ask = async (peer) => { const response = await fetch(`http://127.0.0.1:${port}/api/stats`, { headers: { 'X-Peer': peer } }); return [response.status, (await response.json()).needsSetupCode]; };
    assert.deepEqual([await ask('-'), await ask('192.0.2.7'), await ask('127.0.0.1')], [[200, true], [200, true], [200, false]]);
  } finally {
    child?.kill();
    rmSync(work, { recursive: true, force: true });
  }
});
