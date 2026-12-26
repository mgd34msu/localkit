import assert from 'node:assert/strict';
import test from 'node:test';
import { carelessCatches } from '../verification/load-catches.mjs';
import { processorTime } from './processor-time.mjs';

const loading = await import('../../src/shared/loading.js');
const { guessPassword } = await import('../../src/shared/password-guesses.js');
const { makePassword, rateTyped } = await import('../../src/shared/passwords.js');
const { mergeVaults, readVault } = await import('../../src/shared/vault-data.js');

// ---- Code that cannot be loaded

test('the message for a missing part is recognised again, also behind other words and from a worker', () => {
  const { cannotLoad, loadProblem, workerProblem } = loading, said = cannotLoad('DuckDB');
  assert.equal(loadProblem(new Error(said)), said);
  assert.equal(loadProblem(`Compose YAML could not be parsed: ${cannotLoad()}`), cannotLoad());
  assert.equal(loadProblem(cannotLoad('TeX', ['TeX'])), cannotLoad('TeX', ['TeX']));
  // After a second failure some browsers need a new page.
  assert.match(cannotLoad('DuckDB', [], true), /then try again\. If that does not help, reload the page\.$/);
  assert.equal(loadProblem(cannotLoad('DuckDB', [], true)), cannotLoad('DuckDB', [], true));
  // A worker whose file is missing sends an event without a message.
  assert.equal(workerProblem({}, 'The barcode reader').message, cannotLoad('The barcode reader'));
  assert.equal(workerProblem({ message: 'x is not defined' }, 'The barcode reader').message, 'The barcode reader stopped with an error. x is not defined');
  assert.equal(loadProblem(workerProblem({ message: 'x is not defined' }, 'The barcode reader')), '');
  for (const other of ['The file is damaged.', 'Wrong passphrase.', 'Nothing could not be loaded.']) assert.equal(loadProblem(other), '');
});

// Places that may ignore why something failed. Each has a reason why nobody is told anything wrong.
const FINE = {
  'image-editor.js': ['() => null'], // a small preview in a list
  'main.js': [
    "() => showUnknown('Could not reach the server.'", '() => {}', 'catch { /* BroadcastChannel unavailable */ }', 'catch { if (signal.aborted) return; stopWatching(); toast(`The folder', 'catch { return null; }',
    'catch { /* library recording is best-effort */ }', "() => refuse('The browser could not read that text file.')", "catch { toast('Folder pick cancelled.'); }", 'catch { /* no saved watch folder */ }',
  ], // these are about the server, a folder or the storage, and draw the page only afterwards
  'page-parts.js': ['() => {}'], // a small picture of a drawing, which stays as the browser draws the file itself
  'recipes-page.js': ['() => []', '() => {}'], // how many files a run made, and keeping them in Your Files. The page shows the results themselves
  'result-view.js': ['catch { /* The result itself is there. */ }'], // a button of a result
  'suite-text.js': ['() => [null, text]'], // the outline is made from the whole text then
  'suite-vault.js': ['catch { continue; }'], // the note of a closed tab stays stored, and the next unlocking reads it
  'suite-video.js': ['() => null', "() => { corrections.delete(file); return ''; }", "() => ''"], // the next file is tried, and its message counts. The others only correct the colors of the preview
  // Drags, serial ports and motion sensors. The last one reads the notes again that were stored a moment before.
  'widgets.js': ['() => {}', 'catch { /* Ignore foreign drops. */ }', '() => { allow.hidden = false; }', '() => null'],
  'shared/document-metadata.js': ["catch { left.add('an embedded file", 'catch (error) { if (!/is encrypted/'], // the ZIP reader and the PDF engine are loaded by then
  'shared/frontmatter.js': ['catch { /* The mistake is further up. */ }'], // the reader for YAML has just found that mistake
  'shared/page-text.js': ['() => {}'], // it is loaded ahead of time
  'shared/pdf-erase.js': ['() => null', 'catch { found.unread++; return found; }'], // the PDF engine is loaded by then
  'shared/pdf-image.js': ['() => { throw new Error(`${name'], // the browser's own encoder
  'shared/pdf-open.js': ['catch { /* Encrypted, or', 'catch { throw damagedError(file); }'], // loaded in the line before
  'suite-pdf.js': ['catch { /* Protected, or'], // the same
  'shared/pdf-pages.js': ['() => null'],
  'shared/png.js': ['catch { /* This browser cannot do it in a worker. */ }'], // the browser's own encoder takes over
  'shared/set-frontmatter.js': ['catch { return false; }'], // the reader for YAML is loaded in the line before
  'shared/sheets.js': ['() => {}'],
  'tools/pdf.js': ['() => true', 'catch (error) { if (!error.unreadable ||', 'catch { found.push(i + 1); }'],
};
test('no catch around code that loads a part of LocalKit calls it damaged, wrong or unreadable', () => {
  const careless = carelessCatches().filter(({ file, text }) => !FINE[file]?.some((start) => text.startsWith(start)));
  assert.deepEqual(careless.map(({ file, line, way, text }) => `src/${file}:${line} ${way} ${text.slice(0, 120)}`), [],
    'These catches do not look at the error. Use loadProblem(error) of src/shared/loading.js for the message, or pass the error on. Only if nobody is told anything wrong, add the place to FINE.');
});

// ---- Passwords

test('every generated password has every kind of character, and its bits count only such passwords', async () => {
  for (const [options, kinds] of [[{ length: 4 }, 4], [{ length: 8 }, 4], [{ length: 4, symbols: false }, 3], [{ length: 20 }, 4]]) {
    for (let i = 0; i < 500; i++) {
      const { password } = makePassword(options);
      assert.equal(password.length, options.length);
      assert.equal([/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((kind) => kind.test(password)).length, kinds, password);
    }
  }
  // Four characters, one of each kind: 26 * 26 * 10 * 25 choices in 24 orders
  assert.ok(Math.abs(makePassword({ length: 4 }).bits - Math.log2(26 * 26 * 10 * 25 * 24)) < 1e-9);
  const { tools } = await import('../../src/tools/security.js');
  const { text } = await tools['password-generator'].run({ length: 4, count: 100, upper: true, lower: true, digits: true, symbols: true, ambiguous: true });
  for (const password of text.split('\n')) assert.ok([/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].every((kind) => kind.test(password)) && password.length === 4 && !/[0O1lI]/.test(password), password);
});
test('passwords in other scripts are rated by their letters, words and keyboard rows', async () => {
  const common = ['пароль', 'пароль123', 'Пароль123', 'йцукен123', 'ЙЦУКЕН', 'привет123', 'любовь', 'фывапролдж', 'пароль'.normalize('NFD'), 'κωδικός123', 'ΣΑΓΑΠΏ', 'סיסמה123', 'كلمةالسر', '密码123', '我爱你', 'パスワード', '비밀번호1', '비밀번호'.normalize('NFD')];
  for (const password of common) assert.equal((await rateTyped(password)).label, 'Very weak', password);
  // 33 letters are about 5 bits for each, not the 6.6 of 97 characters.
  const { bits, pool } = await guessPassword('жщфлзхбэъцым');
  assert.equal(pool, 33);
  assert.ok(bits > 12 * 4.9 && bits < 12 * 5.1, `${bits} bits`);
  // Long random ones stay strong.
  const alphabets = ['абвгдежзийклмнопрстуфхцчшщъыьэюя', 'αβγδεζηθικλμνξοπρστυφχψω', 'אבגדהוזחטיכלמנסעפצקרשת', 'ابتثجحخدذرزسشصضطظعغفقكلمنهوي'];
  for (const alphabet of alphabets) {
    let least = Infinity;
    for (let i = 0; i < 100; i++) least = Math.min(least, (await guessPassword(Array.from(crypto.getRandomValues(new Uint8Array(20)), (byte) => alphabet[byte % alphabet.length]).join(''))).bits);
    assert.ok(least > 65, `${alphabet}: ${least} bits`);
  }
});

// ---- The vault and the ciphers

test('joining two large vaults is quick, and new entries stand behind the one that they follow', () => {
  const entry = (id) => ({ id: String(id), title: 'Entry ' + id }), vault = (ids) => readVault(JSON.stringify({ entries: ids.map(entry) }));
  const ids = (value) => value.entries.map((item) => item.id).join(' ');
  const join = (before, theirs, mine) => ids(mergeVaults(vault(before), vault(theirs), vault(mine)));
  assert.equal(join([1, 2, 3], [1, 2, 3, 'x'], ['a', 'b', 1, 'c', 2, 'd', 'e', 3]), 'a b 1 c 2 d e 3 x');
  assert.equal(join([1, 2, 3], ['x', 1, 3], [1, 2, 'c', 3, 'd']), 'x 1 c 3 d');
  assert.equal(join([1, 2, 3], ['x', 3], [2, 'c', 3]), 'c x 3');
  assert.equal(join([], ['x'], ['a', 'b']), 'a b x');
  const many = Array.from({ length: 8000 }, (_, i) => i), before = vault(many), theirs = vault([...many, 'x']), mine = vault(['a', ...many]), start = processorTime();
  const joined = mergeVaults(before, theirs, mine), time = processorTime() - start;
  assert.equal(joined.entries.length, 8002);
  assert.ok(time < 1000, `${time} ms`);
});
test('a short IV for AES-GCM is refused with the reason', async () => {
  const { aesEncrypt } = await import('../../src/shared/crypto.js');
  await assert.rejects(aesEncrypt('AES-GCM', new Uint8Array(24), new Uint8Array(4), 'hello'), /An IV shorter than 8 bytes works only on localhost or HTTPS and not with 192-bit keys\./);
});
