import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { collectValues, customFields, fileInsteadOfText, fromStep, isSecret, removeStoredSecrets, secretsToAsk, storedStep, toStep, withoutSecrets } from '../../src/shared/fields.js';
import { handover, resultNotes, resultText } from '../../src/shared/results.js';
import { asSecret, field, files, number, text, toggle } from '../../src/tools/schema.js';

const folder = new URL('../../src/tools/', import.meta.url);
const catalog = {};
for (const file of readdirSync(folder)) {
  if (!file.endsWith('.js') || file.endsWith('-worker.js') || file === 'schema.js') continue;
  Object.assign(catalog, (await import(new URL(file, folder))).tools);
}

// Fields that look as if they hold a password or key, but do not.
const openFields = {
  'csv-join.key': 'column name', 'json-to-xml.root': 'element name', 'dtmf-generator.keys': 'telephone keys',
  'docker-run-builder.env': 'part of a configuration the user wants back', 'compose-generator.env': 'part of a configuration the user wants back',
  'systemd-unit-generator.env': 'part of a configuration the user wants back', 'mail-auth-records.dkimKey': 'public key',
  'ansible-inventory-builder.sshKey': 'path of a file', 'ssh-key-generator.comment': 'comment',
};
// Tools whose text speaks of passwords or keys, but whose result holds none.
const openTools = {
  'hmac-signer': 'digest', 'encrypt-text': 'encrypted text', 'encrypt-file': 'encrypted file', 'bip39-validator': 'word count and verdict',
  'pdf-protect': 'encrypted PDF', 'pdf-change-password': 'encrypted PDF', 'pdf-unlock': 'PDF', 'hash-generator': 'digest', 'zip-tool': 'unpacked files', 'calendar-planner': 'notes, no result',
};
const looksSecret = /pass(word|phrase|code)?\b|\bpwd\b|\bpin\b|secret|private|mnemonic|recovery|\bseed\b|token|\bkeys?\b|credential|\.env\b|decrypt|jwk|cookie/i;
const makesSecrets = /password|passphrase|\bpin\b|secret|private|key pair|mnemonic|recovery|decrypt|vault|credential|authorization header|random (string|bytes|machine)/i;

test('LK-049 every field that looks like a password, key or phrase is marked secret or listed with a reason', () => {
  const unmarked = Object.entries(catalog).flatMap(([id, tool]) => (tool.fields || [])
    .filter((entry) => ['text', 'textarea', 'password'].includes(entry.type) && !isSecret(entry))
    .filter((entry) => looksSecret.test(entry.id.replace(/([a-z])([A-Z])/g, '$1 $2')) || looksSecret.test(entry.label))
    .map((entry) => `${id}.${entry.id}`)).filter((name) => !openFields[name]);
  assert.deepEqual(unmarked, []);
});

test('LK-049 the fields named in the finding are secret', () => {
  for (const name of ['bip39-seed.input', 'bip39-validator.input', 'mnemonic-backup-sheet.input', 'shamir-secret-sharing.secret', 'shamir-secret-sharing.shareInput', 'aes-cipher.key', 'aes-cipher.input', 'rc4-cipher.key', 'encrypt-text.input', 'pem-der-converter.input']) {
    const [id, key] = name.split('.');
    assert.ok(isSecret(catalog[id].fields.find((entry) => entry.id === key)), name);
  }
  assert.ok(!isSecret(catalog['word-counter'].fields[0]));
});

test('LK-305 every tool that makes or shows passwords, keys or decrypted text is marked secret or listed with a reason', () => {
  const unmarked = Object.entries(catalog).filter(([id, tool]) => !tool.secret && (makesSecrets.test(id.replaceAll('-', ' ')) || makesSecrets.test(tool.description))).map(([id]) => id).filter((id) => !openTools[id]);
  assert.deepEqual(unmarked, []);
  for (const id of ['password-generator', 'passphrase-generator', 'pin-generator', 'ssh-key-generator', 'bip39-generator', 'token-generator', 'totp-generator', 'jwt-generator', 'wireguard-generator', 'csr-generator', 'self-signed-certificate', 'vault-suite', 'secure-notes']) assert.equal(catalog[id].secret, true, id);
});

const loan = [number('amount', 'Loan amount', 20000), number('fee', 'Fee', 5, { optional: true }), field('name', 'Name', 'Ada'), toggle('yearly', 'Yearly', true), files()];

test('LK-321 a cleared number is reported as missing and never replaced by the default', () => {
  const { values, missing } = collectValues(loan, { amount: '', fee: '', name: '', yearly: false });
  assert.deepEqual(values, { amount: '', fee: '', name: '', yearly: false, files: [] });
  assert.deepEqual(missing, [{ id: 'amount', message: 'Enter a value for Loan amount.' }]);
});

test('LK-321 defaults apply only to fields that were never set', () => {
  assert.deepEqual(collectValues(loan, {}), { values: { amount: 20000, fee: 5, name: 'Ada', yearly: true, files: [] }, missing: [] });
  assert.deepEqual(collectValues(loan, { amount: '0', fee: 0 }).values.amount, 0);
  assert.equal(collectValues(loan, { amount: 'abc' }).missing[0].id, 'amount');
});

test('LK-321 a number without a default value in a custom tool may stay empty and reaches the tool as in 1.1.0', () => {
  const fields = customFields([{ id: 'limit', label: 'Limit', type: 'number' }, { id: 'none', label: 'None', type: 'number', value: null }, { id: 'empty', label: 'Empty', type: 'number', value: '' }, { id: 'zero', label: 'Zero', type: 'number', value: 0 }, { id: 'name', label: 'Name', type: 'text' }]);
  const cleared = collectValues(fields, { limit: '', none: '', empty: '', zero: 0, name: '' });
  assert.deepEqual(cleared, { values: { limit: undefined, none: null, empty: '', zero: 0, name: '' }, missing: [] });
  assert.deepEqual(collectValues(fields, {}), cleared);
  assert.equal(collectValues(fields, { limit: 2 }).values.limit, 2);
  assert.deepEqual(collectValues(fields, { zero: '' }).missing.map(({ id }) => id), ['zero']);
  assert.deepEqual(collectValues(customFields([{ id: 'n', label: 'N', type: 'number', optional: false }]), {}).missing.length, 1);
  assert.deepEqual(customFields(undefined), []);
  // Tools of LocalKit say themselves which numbers may stay empty.
  assert.deepEqual(Object.entries(catalog).flatMap(([id, tool]) => (tool.fields || []).filter((entry) => entry.type === 'number' && !entry.optional && [undefined, null, ''].includes(entry.value)).map((entry) => `${id}.${entry.id}`)), []);
});

const locked = [text('input', 'Text'), field('password', 'Password', '', 'password'), asSecret(field('key', 'Key', 'KEY')), field('hint', 'Hint', '', 'password', { optional: true })];

test('LK-042 a stored recipe step holds no secrets and records which ones to ask for', () => {
  const step = { id: 'lock', kind: 'text', values: { input: 'a', password: 'hunter2', key: 'k1' } };
  const stored = storedStep(step, locked);
  assert.deepEqual(stored, { id: 'lock', kind: 'text', values: { input: 'a' }, ask: ['password', 'key'] });
  assert.deepEqual(storedStep(stored, locked), stored);
  assert.deepEqual(secretsToAsk(stored, locked).map((entry) => entry.id), ['password', 'key']);
  assert.deepEqual(secretsToAsk({ ...stored, values: { password: 'hunter2', key: 'k1' } }, locked), []);
  assert.deepEqual(secretsToAsk({ id: 'lock', values: {} }, locked).map((entry) => entry.id), ['password']);
  assert.deepEqual(withoutSecrets(locked, step.values), { input: 'a' });
});

test('LK-049 secrets stored by version 1.1.0 are removed from every profile, everything else stays', () => {
  const data = new Map();
  const storage = { get length() { return data.size; }, key: (index) => [...data.keys()][index], getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  const put = (key, value) => data.set(key, JSON.stringify(value));
  const get = (key) => JSON.parse(data.get(key));
  const step = { id: 'lock', kind: 'auto', values: { input: 'a', password: 'hunter2' } };
  for (const prefix of ['localkit:', 'localkit:p:work:']) {
    put(prefix + 'draft:lock', { input: 'a', key: 'k1' });
    put(prefix + 'draft:plain', { key: 'column' });
    put(prefix + 'presets', { lock: { mine: { input: 'a', key: 'k1' } }, plain: { mine: { key: 'column' } } });
    put(prefix + 'preferences', { theme: 'light', recipes: [{ id: 'r', title: 'R', steps: [step, 'plain'] }] });
    put(prefix + 'recipe-draft', { name: 'R', steps: [step] });
  }
  data.set('localkit:presets-broken', 'not JSON');
  const fieldsOf = (id) => ({ lock: locked, plain: [field('key', 'Column')] })[id];
  assert.equal(removeStoredSecrets(storage, fieldsOf), true);
  for (const prefix of ['localkit:', 'localkit:p:work:']) {
    assert.deepEqual(get(prefix + 'draft:lock'), { input: 'a' });
    assert.deepEqual(get(prefix + 'draft:plain'), { key: 'column' });
    assert.deepEqual(get(prefix + 'presets'), { lock: { mine: { input: 'a' } }, plain: { mine: { key: 'column' } } });
    assert.deepEqual(get(prefix + 'preferences'), { theme: 'light', recipes: [{ id: 'r', title: 'R', steps: [{ id: 'lock', kind: 'auto', values: { input: 'a' }, ask: ['password'] }, 'plain'] }] });
    assert.deepEqual(get(prefix + 'recipe-draft').steps[0].values, { input: 'a' });
  }
  assert.equal(removeStoredSecrets(storage, fieldsOf), false);
});

test('LK-313 a result that is only a file hands over the content of the file, not its name', async () => {
  const page = { name: 'document.html', blob: new Blob(['<h1>One two</h1>'], { type: 'text/html' }) };
  const picture = { name: 'a.png', blob: new Blob([new Uint8Array([137, 80, 78, 71, 0, 1])], { type: 'image/png' }) };
  assert.equal(resultText({ html: '<h1>One two</h1>', files: [page] }), null);
  const passed = await handover({ html: '<h1>One two</h1>', files: [page] });
  assert.equal(passed.text, '<h1>One two</h1>');
  assert.ok(passed.files[0] instanceof File);
  assert.equal((await handover({ stats: { Files: 1 }, files: [page] })).text, '<h1>One two</h1>');
  assert.equal((await handover({ files: [picture] })).text, null);
  assert.equal((await handover({ text: 'kept', files: [page] })).text, 'kept');
  assert.equal((await handover({ text: '' })).text, '');
  assert.deepEqual(await handover(null), { files: [], text: null });
});

test('LK-313 a result whose content is in pictures or PDFs hands over no text, not the figures about them', async () => {
  const picture = { name: 'a.png', blob: new Blob([new Uint8Array([137, 80, 78, 71, 0, 1])], { type: 'image/png' }) };
  const stats = { Dimensions: '2 × 2', Bytes: 6 };
  const passed = await handover({ stats, files: [picture] });
  assert.deepEqual([passed.text, passed.files.map((file) => file.name)], [null, ['a.png']]);
  assert.equal((await handover({ text: null, stats, files: [picture] })).text, null);
  // PEM to DER shows the names of its files as text.
  assert.equal((await handover({ text: 'a.png\na.png', stats, files: [picture, picture] })).text, null);
  assert.equal((await handover({ text: 'a.png holds a picture.', files: [picture] })).text, 'a.png holds a picture.');
  assert.equal((await handover({ stats, files: [{ name: 'long.txt', blob: new Blob([new Uint8Array(26 * 1024 ** 2).fill(97)], { type: 'text/plain' }) }] })).text, null);
  // The colors of a picture and the figures of a calculator are the content.
  assert.equal((await handover({ stats, swatches: ['#112233', '#445566'], files: [picture] })).text, '#112233\n#445566');
  assert.equal((await handover({ stats })).text, 'Dimensions: 2 × 2\nBytes: 6');
  assert.equal((await handover({ stats, files: [] })).text, 'Dimensions: 2 × 2\nBytes: 6');
  assert.equal((await handover({ stats, tree: null, files: [picture] })).text, 'null');
});

test('results can carry notes and a list of skipped input', () => {
  assert.deepEqual(resultNotes({ note: 'a', notes: ['b', ''], skipped: ['line 3', { input: 'x.png', reason: 'Not a picture.' }] }),
    { notes: ['a', 'b'], skipped: [{ input: 'line 3', reason: '' }, { input: 'x.png', reason: 'Not a picture.' }] });
  assert.deepEqual(resultNotes({ notes: 'one' }).notes, ['one']);
  assert.deepEqual(resultNotes(undefined), { notes: [], skipped: [] });
});

test('files without a type are passed on with the type that their name says', async () => {
  const bytes = new Uint8Array([137, 80, 78, 71, 0, 1]);
  const type = async (file) => (await handover({ files: [file] })).files[0].type;
  assert.equal(await type({ name: 'photo.PNG', blob: new Blob([bytes], { type: 'application/octet-stream' }) }), 'image/png');
  assert.equal(await type({ name: 'a.b.pdf', blob: new Blob([bytes]) }), 'application/pdf');
  assert.equal(await type(new File([bytes], 'clip.mp4')), 'video/mp4');
  assert.equal(await type({ name: 'photo.png', blob: new Blob([bytes], { type: 'image/webp' }) }), 'image/webp');
  assert.equal(await type({ name: 'vault.bin', blob: new Blob([bytes]) }), 'application/octet-stream');
  assert.equal(await type({ name: 'constructor', blob: new Blob([bytes]) }), 'application/octet-stream');
});

test('LK-313 text and tree that are undefined count as absent', () => {
  assert.equal(resultText({ text: undefined, table: { headers: ['a', 'b'], rows: [[1, 2]] } }), 'a\tb\n1\t2');
  assert.equal(resultText({ tree: undefined, stats: { Kept: 2 } }), 'Kept: 2');
  assert.equal(resultText({ tree: null }), 'null');
});

test('LK-321 a recipe step stores a cleared number as null, and an empty one from 1.1.0 means 0', () => {
  const entered = { amount: '', fee: 2, name: '', yearly: false };
  const step = JSON.parse(JSON.stringify({ values: toStep(loan, entered) }));
  assert.deepEqual(step.values, { amount: null, fee: 2, name: '', yearly: false });
  assert.deepEqual(fromStep(loan, step.values), entered);
  assert.deepEqual(collectValues(loan, fromStep(loan, step.values)).missing.map(({ id }) => id), ['amount']);
  assert.deepEqual(collectValues(loan, fromStep(loan, { amount: '', name: '' })), { values: { amount: 0, fee: 5, name: '', yearly: true, files: [] }, missing: [] });
  assert.deepEqual(fromStep(undefined, { a: '' }), { a: '' });
  assert.deepEqual(fromStep(loan, undefined), {});
});

test('LK-324 the tools that read a chosen file instead of their text are known', async () => {
  const names = Object.keys(catalog).filter((id) => fileInsteadOfText(catalog[id].fields || []));
  for (const id of ['json-formatter', 'csv-studio', 'markdown-to-html', 'text-to-pdf', 'hmac-signer', 'base64', 'msgpack-viewer', 'cert-inspector', 'ics-parser']) assert.ok(names.includes(id), id);
  for (const id of ['logo-qr-generator', 'secret-scanner', 'base64-file-converter', 'docx-to-pdf', 'image-watermark', 'invoice-generator', 'pdf-watermark', 'file-hash']) assert.ok(!names.includes(id), id);
  const context = { signal: new AbortController().signal, progress() {} };
  const outcome = async ({ fields, run }, input, chosen) => {
    try { return JSON.stringify(await run(collectValues(fields, { input, files: chosen }).values, context), (_, value) => value instanceof Blob ? value.size : value); }
    catch (error) { return 'Error: ' + error.message; }
  };
  let compared = 0;
  for (const id of names) {
    const tool = catalog[id];
    if (fileInsteadOfText(tool.fields).multiple) continue;
    const main = tool.fields.find((entry) => entry.id === 'input');
    const text = main.value || main.placeholder;
    const [extension] = fileInsteadOfText(tool.fields).accept.match(/\.\w+/) || ['.txt'];
    const chosen = [new File(['first line of the file'], 'own' + extension)];
    const alone = await outcome(tool, text, []);
    // Tools that need a page do not run here.
    if (!text || alone.startsWith('Error')) continue;
    const both = await outcome(tool, text, chosen);
    assert.notEqual(both, alone, `${id} ignores the file`);
    assert.equal(both, await outcome(tool, 'other text', chosen), `${id} reads the text`);
    compared++;
  }
  assert.ok(compared > 35, String(compared));
});

test('LK-305 the name of every autosave follows from the name of its Studio, so that it can be stopped', () => {
  const source = new URL('../../src/', import.meta.url);
  const names = readdirSync(source).filter((file) => file.endsWith('.js')).flatMap((file) => [...readFileSync(new URL(file, source), 'utf8').matchAll(/makeAutosaver\('([^']+)'/g)].map((match) => match[1]));
  const studios = Object.values(catalog).map((tool) => tool.widget).filter((widget) => /-(?:suite|editor)$/.test(widget || '')).map((widget) => 'autosave-' + widget.replace(/-(?:suite|editor)$/, ''));
  assert.equal(names.length, 10);
  for (const name of names) assert.ok(studios.includes(name), name);
  // Only tools of this group are known to save work by themselves, so that a result is offered instead of opened.
  const group = new Map(['reference-catalog.json', 'catalog-additions.json'].flatMap((file) => JSON.parse(readFileSync(new URL(file, source), 'utf8'))).map(([id, , entry]) => [id, entry]));
  for (const [id, tool] of Object.entries(catalog)) if (names.includes('autosave-' + String(tool.widget).replace(/-(?:suite|editor)$/, ''))) assert.equal(group.get(id), 'studios', id);
});
