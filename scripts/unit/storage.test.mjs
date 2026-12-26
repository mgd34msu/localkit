import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, createHmac, createCipheriv, pbkdf2Sync, webcrypto } from 'node:crypto';

// Stand-ins for the browser objects that src/storage.js uses. `room` is the number of characters that fit.
let room = Infinity;
const stored = {};
Object.defineProperties(stored, {
  getItem: { value: key => Object.hasOwn(stored, key) ? stored[key] : null },
  setItem: { value: (key, value) => {
    const used = Object.entries(stored).reduce((sum, [name, text]) => sum + (name === key ? 0 : name.length + text.length), 0);
    if (used + key.length + String(value).length > room) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    stored[key] = String(value);
  } },
  removeItem: { value: key => { delete stored[key]; } },
});
globalThis.localStorage = stored;
globalThis.BroadcastChannel = undefined;
const emptyStorage = () => { Object.keys(stored).forEach(key => { delete stored[key]; }); room = Infinity; };

const shared = await import('../../src/shared/crypto.js').catch(() => ({}));
const storage = await import('../../src/storage.js');
const { faultIn, usablePart } = await import('../../src/shared/stored.js');
const hex = bytes => Buffer.from(bytes).toString('hex');
const bytes = text => Uint8Array.from(Buffer.from(text, 'hex'));

// Runs the same code with Web Crypto and without it, as on a plain HTTP page.
async function bothWays(run) {
  const native = await run('Web Crypto');
  Object.defineProperty(webcrypto, 'subtle', { value: undefined, configurable: true });
  let bundled;
  try { bundled = await run('@noble'); } finally { delete webcrypto.subtle; }
  assert.deepEqual(bundled, native);
  return native;
}
const plainHttp = async run => {
  Object.defineProperty(webcrypto, 'subtle', { value: undefined, configurable: true });
  try { return await run(); } finally { delete webcrypto.subtle; }
};

test('LK-057 hashes, HMAC and PBKDF2 are the same with and without Web Crypto', async () => {
  const long = Buffer.alloc((1 << 24) + 77, 'localkit');
  for (const algorithm of ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512']) {
    const name = algorithm.replace('-', '').toLowerCase();
    for (const data of ['', 'abc', long]) assert.equal(hex(await bothWays(() => shared.digest(algorithm, data))), createHash(name).update(data).digest('hex'));
    for (const key of ['', 'key', 'k'.repeat(200)]) assert.equal(hex(await bothWays(() => shared.hmac(algorithm, key, 'message ü'))), createHmac(name, key).update('message ü').digest('hex'));
  }
  // RFC 6070 has SHA-1 vectors; the SHA-256 result is compared with OpenSSL through node:crypto.
  assert.equal(hex(await bothWays(() => shared.pbkdf2('password', 'salt', { iterations: 4096, length: 20, algorithm: 'SHA-1' }))), '4b007901b765489abead49d926f721d065a429c1');
  assert.equal(hex(await bothWays(() => shared.pbkdf2('pässwörd', 'salt', { iterations: 1000 }))), pbkdf2Sync('pässwörd', 'salt', 1000, 32, 'sha256').toString('hex'));
});

test('LK-057 AES gives the same bytes with and without Web Crypto and as OpenSSL', async () => {
  const text = 'Meet me at the park, naïve reader.';
  for (const size of [16, 24, 32]) {
    const key = createHash('sha256').update('key').digest().subarray(0, size);
    for (const mode of ['CBC', 'CTR', 'GCM']) {
      const iv = createHash('sha256').update('iv').digest().subarray(0, mode === 'GCM' ? 12 : 16);
      const reference = createCipheriv(`aes-${size * 8}-${mode.toLowerCase()}`, key, iv);
      const expected = Buffer.concat([reference.update(text, 'utf8'), reference.final(), mode === 'GCM' ? reference.getAuthTag() : Buffer.alloc(0)]);
      const encrypted = await bothWays(() => shared.aesEncrypt('AES-' + mode, key, iv, text));
      assert.equal(hex(encrypted), expected.toString('hex'), `${mode} ${size}`);
      assert.equal(Buffer.from(await bothWays(() => shared.aesDecrypt('AES-' + mode, key, iv, encrypted))).toString(), text);
    }
  }
  const wrong = () => shared.aesDecrypt('AES-GCM', new Uint8Array(32), new Uint8Array(12), new Uint8Array(40));
  await assert.rejects(wrong, { name: 'DecryptError' });
  await plainHttp(() => assert.rejects(wrong, { name: 'DecryptError' }));
  await assert.rejects(shared.aesEncrypt('AES-CBC', new Uint8Array(32), new Uint8Array(12), 'x'), /16 bytes/);
  await assert.rejects(shared.aesEncrypt('AES-CBC', new Uint8Array(15), new Uint8Array(16), 'x'), /15 bytes/);
});

test('LK-057 AES key wrap matches RFC 3394', async () => {
  const kek = bytes('000102030405060708090A0B0C0D0E0F1011121314151617'), key = bytes('00112233445566778899AABBCCDDEEFF');
  const wrapped = await shared.aesWrapKey(kek, key);
  assert.equal(hex(wrapped), '96778b25ae6ca435f92b5b97c050aed2468ab8a17ad84e5d');
  assert.equal(hex(await shared.aesUnwrapKey(kek, wrapped)), hex(key));
  await assert.rejects(shared.aesUnwrapKey(new Uint8Array(24), wrapped), { name: 'DecryptError' });
});

test('LK-057 Ed25519 keys and signatures work with Web Crypto', async () => {
  const { publicKey, privateKey } = await shared.ed25519Keys(), message = 'sign me', data = new TextEncoder().encode(message);
  const signature = await shared.ed25519Sign(privateKey, message);
  const imported = await webcrypto.subtle.importKey('raw', publicKey, 'Ed25519', false, ['verify']);
  assert.equal(await webcrypto.subtle.verify('Ed25519', imported, signature, data), true);
  const native = await webcrypto.subtle.importKey('pkcs8', privateKey, 'Ed25519', true, ['sign']);
  assert.equal(hex(await webcrypto.subtle.sign('Ed25519', native, data)), hex(signature));
  assert.equal(hex(await webcrypto.subtle.exportKey('pkcs8', native)), hex(privateKey));
  // A key pair made by Web Crypto, as version 1.1.0 stored it.
  const pair = await webcrypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const old = { private: new Uint8Array(await webcrypto.subtle.exportKey('pkcs8', pair.privateKey)), public: new Uint8Array(await webcrypto.subtle.exportKey('raw', pair.publicKey)) };
  assert.equal(await shared.ed25519Verify(old.public, await shared.ed25519Sign(old.private, message), message), true);
  assert.equal(await shared.ed25519Verify(old.public, signature, message), false);
});

test('LK-008 LK-331 encrypted text opens with and without Web Crypto, also when it is long', async () => {
  // Written by encryptText() of version 1.1.0 with the passphrase 'correct horse'.
  const old = { app: 'localkit-backup', v: 1, salt: 'AAECAwQFBgcICQoLDA0ODw==', iv: 'AAECAwQFBgcICQoL', data: 'IFZSv3S20lopGLCo+9B+B4mGvGyql8lCszG6dkLcO2Fx1w==' };
  for (const run of [work => work(), plainHttp]) assert.equal(await run(() => storage.decryptText(old, 'correct horse')), 'Grüße from 1.1.0');
  const text = 'ä0123456789'.repeat(100000);
  const secure = await storage.encryptText(text, 'passphrase');
  assert.deepEqual(Object.keys(secure), ['app', 'v', 'salt', 'iv', 'data']);
  assert.equal(await plainHttp(() => storage.decryptText(secure, 'passphrase')), text);
  const plain = await plainHttp(() => storage.encryptText(text, 'passphrase'));
  assert.equal(await storage.decryptText(plain, 'passphrase'), text);
  await assert.rejects(storage.decryptText(plain, 'wrong'), { name: 'DecryptError' });
  await plainHttp(() => assert.rejects(storage.decryptText(plain, 'wrong'), { name: 'DecryptError' }));
  await assert.rejects(storage.decryptText({ app: 'other' }, 'passphrase'), /Not an encrypted LocalKit backup/);
});

test('LK-054 save() says whether the value was stored and reports a full storage once', () => {
  emptyStorage();
  const messages = [];
  storage.onSaveProblem(message => messages.push(message));
  assert.equal(storage.save('note', 'short'), true);
  room = 200;
  assert.equal(storage.save('note', 'x'.repeat(300)), false);
  assert.equal(storage.save('note', 'x'.repeat(301)), false);
  assert.equal(storage.load('note', ''), 'short');
  assert.deepEqual(messages, ['Browser storage is full.']);
  assert.equal(storage.saveProblem(), messages[0]);
  room = Infinity;
  assert.equal(storage.save('note', 'x'.repeat(300)), true);
  assert.deepEqual(messages.slice(1), ['']);
  storage.onSaveProblem(() => {});
});

test('LK-756 load() ignores a stored value of the wrong kind', () => {
  emptyStorage();
  stored['localkit:recent'] = '{}';
  stored['localkit:presets'] = '[]';
  stored['localkit:usage'] = '7';
  stored['localkit:scratchpad'] = '{"a":1}';
  assert.deepEqual(storage.load('recent', []), []);
  assert.deepEqual(storage.load('presets', {}), {});
  assert.deepEqual(storage.load('usage', {}), {});
  assert.equal(storage.load('scratchpad', ''), '');
  assert.equal(storage.load('recent', null), null);
  stored['localkit:other'] = '{"a":1}';
  assert.deepEqual(storage.load('other', null), { a: 1 }, 'a key without a known shape is returned as it is');
});

test('LK-756 load() drops the damaged parts of a stored value and keeps the rest', () => {
  emptyStorage();
  const usable = (key, value, fallback) => {
    stored['localkit:' + key] = JSON.stringify(value);
    return storage.load(key, fallback);
  };
  const service = { name: 'NAS', url: 'http://nas.lan' }, recipe = { id: 'a', title: 'A', steps: ['json-formatter', { id: 'word-counter', values: {}, kind: 'text' }] };
  assert.deepEqual(usable('preferences', { theme: 'dark', copies: true, pinnedTools: {}, services: [{}, service, 5], recipes: [{}, recipe], collections: { a: ['x', 1], b: 2 }, dropRules: [{}], unknown: 7 }, {}),
    { theme: 'dark', copies: true, services: [service], recipes: [recipe], collections: { a: ['x'] }, dropRules: [], unknown: 7 });
  assert.deepEqual(usable('preferences', { recipes: {} }, {}), {});
  assert.equal(usable('recipe-draft', {}, null), null);
  assert.deepEqual(usable('habits', { list: 1, checks: { a: ['2026-01-01'] } }, {}), { checks: { a: ['2026-01-01'] } });
  assert.deepEqual(usable('budget', [{}, { label: 'rent', amount: 5, kind: 'out' }], []), [{ label: 'rent', amount: 5, kind: 'out' }]);
  assert.deepEqual(usable('kanban', { todo: 1, done: ['a'] }, {}), { done: ['a'] });
  assert.deepEqual(usable('recent', [null, { id: 'a', name: 'a.txt' }, { id: 5 }], []), [{ id: 'a', name: 'a.txt' }]);
  assert.deepEqual(storage.rowsOf('recent'), [{ id: 'a', name: 'a.txt' }]);
});

test('LK-756 faultIn() names the place that does not fit', () => {
  const faults = {
    preferences: [[{ services: [{}] }, '"preferences.services[0].name" must be text'], [{ services: [{ name: 'a', url: 'nas' }] }, '"preferences.services[0].url" must be an http(s) address'], [{ pinnedTools: {} }, '"preferences.pinnedTools" must be a list'], [[], '"preferences" must be an object']],
    'recipe-draft': [[{}, '"recipe-draft.steps" must be a list'], [{ steps: [{ id: 'aes-cipher', ask: 5 }] }, '"recipe-draft.steps[0].ask" must be a list']],
    habits: [[{ list: 1 }, '"habits.list" must be a list']],
    budget: [[[{}], '"budget[0].label" must be text']],
    recent: [[{}, '"recent" must be a list'], [[null], '"recent[0]" must be an object']],
    usage: [[{ a: 'x' }, '"usage.a" must be a number']],
    'draft:json-formatter': [[[], '"draft:json-formatter" must be an object']],
    'autosave-text': [[5, '"autosave-text" must be an object']],
    vault: [[{ app: 'localkit-backup' }, '"vault.salt" must be text']],
  };
  for (const [name, cases] of Object.entries(faults)) for (const [value, fault] of cases) assert.equal(faultIn(name, value), fault);
  for (const [name, value] of [['preferences', { theme: null, services: [{ name: 'a', url: 'HTTP://nas' }] }], ['recent', null], ['unknown', 5], ['usage', { a: null }]]) assert.equal(faultIn(name, value), '');
  assert.deepEqual(usablePart('vault', { app: 'x' }), { app: 'x' }, 'the page of a damaged vault says that it is damaged');
});

test('LK-054 a quiet save() leaves it to the caller to tell the user', () => {
  emptyStorage();
  const messages = [];
  storage.onSaveProblem(message => messages.push(message));
  room = 100;
  assert.equal(storage.saveText('note', '"' + 'x'.repeat(200) + '"', true), false);
  assert.deepEqual(messages, []);
  assert.equal(storage.saveText('note', '"text"', true), true);
  assert.equal(storage.load('note', ''), 'text');
  room = Infinity;
  storage.onSaveProblem(() => {});
});

test('LK-055 profiles: keys, list and clearing stay separate', () => {
  emptyStorage();
  for (const key of ['localkit:favorites', 'localkit:p:work:favorites', 'localkit:p:old:history', 'localkit:active-profile', 'other']) stored[key] = '[]';
  stored['localkit:profiles'] = '["work"]';
  assert.deepEqual(storage.profileKeys('main'), ['localkit:favorites']);
  assert.deepEqual(storage.profileKeys('work'), ['localkit:p:work:favorites']);
  assert.deepEqual(storage.listProfiles(), ['main', 'work', 'old']);
  storage.clearPreferences('main');
  assert.deepEqual(Object.keys(stored).sort(), ['localkit:active-profile', 'localkit:p:old:history', 'localkit:p:work:favorites', 'localkit:profiles', 'other']);
  storage.clearPreferences(null);
  assert.deepEqual(Object.keys(stored), ['other']);
});

test('LK-007 file names record profile and kind, and names of version 1.1.0 are recognised', () => {
  assert.deepEqual(storage.fileInfo(storage.fileName('recent', 'a~1~2', 'work')), { profile: 'work', kind: 'recent', id: 'a~1~2' });
  assert.deepEqual(storage.fileInfo('main:autosave:image-layer-0'), { profile: 'main', kind: 'autosave', id: 'image-layer-0' });
  assert.deepEqual(storage.fileInfo('work:1766400000000-a1b2c3'), { profile: 'work', kind: 'library', id: '1766400000000-a1b2c3' });
  assert.deepEqual(storage.fileInfo('alpha.txt~14~1766400000000'), { profile: null, kind: 'recent', id: 'alpha.txt~14~1766400000000' });
  assert.deepEqual(storage.fileInfo('main: notes.txt~14~1766400000000'), { profile: null, kind: 'recent', id: 'main: notes.txt~14~1766400000000' });
});

// Stand-ins for private file storage and IndexedDB. As in a browser, a file that was read from private file storage
// loses its content once that file is written again or deleted, and IndexedDB takes a file without content. In Firefox and
// Safari (`isFirm` = false) a file from the database loses its content as well once its entry is deleted.
const opfs = new Map(), idb = new Map();
let canWrite = true, isFirm = true;
const gone = () => { throw Object.assign(new Error('The file could not be read.'), { name: 'NotReadableError' }); };
class DirectoryFile extends File {
  constructor(name) { super([opfs.get(name).content], name); this.entry = opfs.get(name); this.key = name; }
  slice(...range) { return this.isThere() ? super.slice(...range) : { arrayBuffer: async () => gone() }; }
  async arrayBuffer() { return this.isThere() ? super.arrayBuffer() : gone(); }
  isThere() { return opfs.get(this.key) === this.entry; }
}
class DatabaseFile extends File {
  constructor(id) { super([idb.get(id)], id, { type: idb.get(id).type }); this.id = id; this.entry = idb.get(id); }
  slice(...range) { return this.isThere() ? super.slice(...range) : { arrayBuffer: async () => gone() }; }
  async arrayBuffer() { return this.isThere() ? super.arrayBuffer() : gone(); }
  isThere() { return isFirm || idb.get(this.id) === this.entry; }
}
globalThis.FileSystemFileHandle = class {
  constructor(name) { this.name = name; this.kind = 'file'; }
  async getFile() { return new DirectoryFile(this.name); }
  async createWritable() {
    let content = '';
    return {
      write: async file => { if (!canWrite) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); content = await file.arrayBuffer(); },
      close: async () => { opfs.set(this.name, { content }); },
      abort: async () => {},
    };
  }
};
const directory = {
  async getFileHandle(name, { create } = {}) {
    if (!opfs.has(name)) { if (!create) throw Object.assign(new Error('not found'), { name: 'NotFoundError' }); opfs.set(name, { content: '' }); }
    return new FileSystemFileHandle(name);
  },
  async removeEntry(name) { if (!opfs.delete(name)) throw new Error('not found'); },
  async *entries() { for (const name of opfs.keys()) yield [name, new FileSystemFileHandle(name)]; },
};
Object.defineProperty(globalThis, 'navigator', { value: { storage: { getDirectory: async () => directory } }, configurable: true });
const actions = { put: (file, id) => { idb.set(id, file); }, get: id => !isFirm && idb.get(id) instanceof Blob ? new DatabaseFile(id) : idb.get(id), delete: id => { idb.delete(id); }, getAll: () => [...idb.values()], getAllKeys: () => [...idb.keys()] };
globalThis.indexedDB = {
  open() {
    const request = {};
    const objectStore = { transaction: {} };
    for (const [name, run] of Object.entries(actions)) objectStore[name] = (...values) => {
      const step = {};
      setTimeout(() => { step.result = run(...values); step.onsuccess?.(); objectStore.transaction.oncomplete(); });
      return step;
    };
    objectStore.openCursor = () => {
      const step = {}, entries = [...idb], next = () => setTimeout(() => {
        const entry = entries.shift();
        step.result = entry ? { key: entry[0], value: entry[1], continue: next } : null;
        step.onsuccess();
      });
      next();
      return step;
    };
    request.result = { transaction: () => ({ objectStore: () => objectStore, addEventListener() {} }), close() {} };
    setTimeout(() => request.onsuccess());
    return request;
  },
};
const content = async id => (await storage.cachedFile('get', id))?.text();
const put = (id, text) => storage.cachedFile('put', id, new Blob([text]));
const emptyFiles = () => { opfs.clear(); idb.clear(); canWrite = true; };

test('LK-336 fileCopy() stays readable when the stored file is written again or deleted', async () => {
  emptyFiles();
  await put('main:recent:a', 'first');
  const live = await storage.cachedFile('get', 'main:recent:a'), copy = await storage.fileCopy('main:recent:a');
  await put('main:recent:a', 'second');
  await assert.rejects(live.arrayBuffer(), { name: 'NotReadableError' });
  assert.equal(await copy.text(), 'first');
  const second = await storage.fileCopy('main:recent:a');
  await storage.cachedFile('delete', 'main:recent:a');
  assert.equal(await second.text(), 'second');
  assert.equal(await storage.fileCopy('main:recent:a'), undefined);
  // Over plain HTTP the files are in the database, here as in Firefox and Safari.
  [canWrite, isFirm] = [false, false];
  try {
    await storage.cachedFile('put', 'main:recent:b', new Blob(['in the database'], { type: 'text/csv' }));
    const stored = await storage.cachedFile('get', 'main:recent:b'), kept = await storage.fileCopy('main:recent:b');
    await storage.cachedFile('delete', 'main:recent:b');
    await assert.rejects(stored.arrayBuffer(), { name: 'NotReadableError' });
    assert.deepEqual([await kept.text(), kept.type], ['in the database', 'text/csv']);
  } finally { isFirm = true; emptyFiles(); }
});

test('LK-764 a file counts as gone only when both storages could be read and do not have it', async () => {
  emptyFiles();
  const { getDirectory } = navigator.storage, { open } = indexedDB, { getFileHandle } = directory, fails = name => async () => { throw Object.assign(new Error(name), { name }); };
  await put('main:library:there', 'x');
  canWrite = false;
  await put('main:library:in-database', 'x');
  assert.deepEqual(await Promise.all(['there', 'in-database', 'lost'].map(id => storage.isFileGone('main:library:' + id))), [false, false, true]);
  try {
    for (const reason of ['UnknownError', 'SecurityError', 'NotFoundError']) {
      navigator.storage.getDirectory = fails(reason);
      assert.equal(await storage.isFileGone('main:library:lost'), false, reason);
    }
    navigator.storage.getDirectory = undefined; // plain HTTP
    assert.equal(await storage.isFileGone('main:library:lost'), false);
    navigator.storage.getDirectory = getDirectory;
    directory.getFileHandle = fails('InvalidStateError');
    assert.equal(await storage.isFileGone('main:library:lost'), false);
    directory.getFileHandle = getFileHandle;
    indexedDB.open = () => { throw new Error('blocked'); };
    assert.equal(await storage.isFileGone('main:library:lost'), false);
  } finally { Object.assign(navigator.storage, { getDirectory }); Object.assign(directory, { getFileHandle }); Object.assign(indexedDB, { open }); emptyFiles(); }
});

test('LK-333 deleteFiles() leaves files that another profile lists', async () => {
  emptyStorage();
  emptyFiles();
  for (const id of ['own', 'shared']) await put('main:library:' + id, id);
  await put('main:recent:shared', 'copy');
  stored['localkit:profiles'] = '["main","work"]';
  stored['localkit:p:work:your-files'] = JSON.stringify([{ id: 'a', name: 'a.txt', blobId: 'main:library:shared' }]);
  stored['localkit:p:work:recent'] = JSON.stringify([{ id: 'b', name: 'b.txt', saved: true, copy: 'main:recent:shared' }]);
  assert.deepEqual(await storage.deleteFiles({ profile: 'main', kind: 'library' }), []);
  assert.deepEqual((await storage.storedFiles()).map(file => file.name).sort(), ['main:library:shared', 'main:recent:shared']);
  await storage.deleteFiles({ profile: 'main' });
  assert.equal((await storage.storedFiles()).length, 2);
  await storage.deleteFiles();
  assert.equal((await storage.storedFiles()).length, 0);
  emptyStorage();
});

test('LK-054 a file without content does not replace or delete the stored one, and the user is told', async () => {
  const messages = [];
  storage.onSaveProblem(message => messages.push(message));
  for (const where of ['private file storage', 'IndexedDB']) {
    emptyFiles();
    await put('main:autosave:source', 'moved');
    const source = await storage.cachedFile('get', 'main:autosave:source');
    await put('main:autosave:source', 'changed');
    canWrite = where !== 'IndexedDB';
    await put('main:autosave:clip', 'good');
    assert.deepEqual([opfs.has(encodeURIComponent('main:autosave:clip')), idb.has('main:autosave:clip')], [canWrite, !canWrite]);
    messages.length = 0;
    await assert.rejects(storage.cachedFile('put', 'main:autosave:clip', source), { name: 'UnreadableFile' });
    assert.equal(await content('main:autosave:clip'), 'good', where);
    assert.match(messages.join(), /^A file can no longer be read, because it was changed, moved or deleted\. Open it again\.$/);
    // A name that is new leaves nothing behind.
    await assert.rejects(storage.cachedFile('put', 'main:autosave:new', source), { name: 'UnreadableFile' });
    assert.equal(await content('main:autosave:new'), undefined);
    assert.equal((await storage.storedFiles()).some(file => file.id === 'new'), false);
    await put('main:autosave:clip', 'better');
    assert.equal(messages.at(-1), '');
  }
  storage.onSaveProblem(() => {});
});

test('LK-039 a stored file whose content is gone counts as missing', async () => {
  emptyFiles();
  await put('main:autosave:source', 'moved');
  const source = await storage.cachedFile('get', 'main:autosave:source');
  await storage.cachedFile('delete', 'main:autosave:source');
  // What Video Studio of version 1.1.0 left behind: an empty private file, and a file without content in IndexedDB.
  opfs.set(encodeURIComponent('main:autosave:video-clip-1'), { content: '' });
  idb.set('main:autosave:video-clip-1', source);
  for (const read of [id => storage.cachedFile('get', id), storage.fileCopy]) await assert.rejects(read('main:autosave:video-clip-1'), { name: 'UnreadableFile' });
  await put('main:autosave:video-clip-1', 'new content');
  assert.equal(await content('main:autosave:video-clip-1'), 'new content');
  assert.equal(idb.size, 0);
});

test('LK-707 what the autosave notes in the database is no file, and goes with the files of its project', async () => {
  emptyFiles();
  canWrite = false;
  await put('main:autosave:image-layer-a', 'picture');
  idb.set('main:autosave:image-leaving', { savedAt: 1, files: [] });
  idb.set('main:autosave:image-leaving-000000', { size: 10, data: '{}' });
  idb.set('main:autosave:image2-leaving', { savedAt: 1, files: [] });
  assert.deepEqual((await storage.storedFiles()).map(file => file.id), ['image-layer-a']);
  assert.deepEqual(await storage.deleteFiles({ profile: 'main', kind: 'autosave', start: 'image-' }), []);
  assert.deepEqual([...idb.keys()], ['main:autosave:image2-leaving']);
  emptyFiles();
});

test('an imported value is marked by the white space at its end, and a backup leaves that out', async () => {
  emptyStorage();
  emptyFiles();
  const { createBackup, restoreBackup } = await import('../../src/backup.js');
  const backup = { 'localkit:snippets': '[{"name":"a","body":"b"}]', 'localkit:autosave-text': '{"savedAt":1,"projectTitle":"Note","text":"x"}' };
  stored['localkit:snippets'] = backup['localkit:snippets'];
  // The text is a new one each time, also when nothing in it has changed. A Studio compares the text of its project.
  const texts = new Set();
  for (let i = 0; i < 3; i++) {
    await restoreBackup(backup);
    assert.match(stored['localkit:snippets'], /\]\s+$/);
    texts.add(stored['localkit:snippets']);
    assert.deepEqual({ ...stored, 'localkit:snippets': stored['localkit:snippets'].trimEnd() }, backup);
  }
  assert.equal(texts.size, 3);
  assert.deepEqual((await createBackup()).profile, backup);
  assert.deepEqual(storage.load('snippets', []), [{ name: 'a', body: 'b' }]);
  emptyStorage();
});
