import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, pbkdf2Sync, randomBytes, sign, verify } from 'node:crypto';
import test from 'node:test';
import { makePassword, makePhrase, rate, rateTyped } from '../../src/shared/passwords.js';
import { ed25519Keys, ed25519Sign, ed25519Verify } from '../../src/shared/crypto.js';
import { mergeVaults, NotAVault, onlyChanges, readVault, sameVault, withEntry, withSeen, withSteps } from '../../src/shared/vault-data.js';

// An open channel would keep Node running.
globalThis.BroadcastChannel = undefined;
const { encryptText, sealer } = await import('../../src/storage.js');

// A backup that version 1.1.0 has downloaded, with the password 'pässwort 1', and a signature of 'hello' made there.
const OLD = JSON.parse('{"app":"localkit-backup","v":1,"salt":"9u8dxWFQsxiWM6JSOa+pUA==","iv":"/8itVmMhfJDyoFvn","data":"+DOgHdM57jX+GNAUuRShww8mPfpM7n8DyXgir65BlbzBlNkl5zlDqr86j+nvATc+JqV2MGuY345w2nyGjQCJ4/wSMveFaezrd49os4z0r9gPNcHtbAQJoMVP3sSPWqqw0ahSAOqzhfYxSl55tFZ++YCwVzfbbVtKP1Koc/VxmsLYNKbI0+uCJYTe58G1aanKiqhBsGtog7qdCZm04TJgcp6eQrkPHxpVT9KqtfEBvkJGqM38+Tm9Q8IdqLXRVbfxqrO45uGk4OXPVYTKp8IQ0WeX95YjidslB1+NTUrM1de7pwO/dFIb4SjHTA98YcrUN3CP+gQquqTR520oagpP5uIOehN6E0nBqx/vdrVjetKuYE78u6ILbKBOHep9P/dJKIp/6fXioYQzTJCVJ3dhKMqd/qplu2nId0pIXIxpwJOOwcE0qqBmI+tQa7S8Q/F1hqZrdNvZZZyAbk1UQmfRDK1EhnjUCDGk8Vs/XYyFvEE+FTXBprfyHmBjzCFkikf00RRoBAPJDiIMo+EoYOWU8geWMZNfmbPCbgdBVMiuxASkZ8RlKfbKWmJcxRaDAkVk3HT7Zbr7kKa9Tnm9LyP4o63hYLGCiiDqTsqPpyF/v/X6Z419CAj6GYo/po3oi23vhVh0y1JfnKf1esNC6INzXoRYIelVGga0PyBbMpHMJsGHccvCjv7s7w8Lagp5OgksDR0Ass7SvKuEs5NtZhobHogNLVGkC6LR+1nbY9dQ+S2XnQhjGgDUkIgsH3ATJrcj9az6BQFvriXmB4z3e548kaWrhaM4Iub9fEH3hRf5OublD+Nc9mVwmQa5/+DrZ0C7QGL5gxdXXXVe8mDGY4GbUn6A/26cJvchqjs/GWYl13N0xOqsj5BpvRtDFLBq0sEAnjNas+eA1dQ18M8WRIXMRX8axv3/9ksrOwMxlCqo/sw7GS0CNTiJvR+gd6Nvp5ngQTOOm4MhI6lUsTkAAOB9jh+wYMOPPT/ZJ2IRI+Xl4aHyL9ZmnojW5HtaS+HO0UFhT2I="}');
const OLD_SIGNATURE = 'H+i7wiPcSmSdpI/amsS8qC8rsy3eajs9U2N3R+lbUFjwHpUwNcX3mb2PUw1kQXNXtuaD72wB1UaYVlj/quyxDg==';

// ---- Passwords

test('LK-088 a phrase has six of 2048 words and is rated by the number of choices', async () => {
  const { wordlist } = await import('@scure/bip39/wordlists/english.js');
  const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    const { password, bits } = makePhrase();
    const [, words, number] = password.match(/^(.+)-(\d+)$/);
    assert.equal(words.split('-').length, 6);
    for (const [at, word] of words.split('-').entries()) {
      assert.match(word, at ? /^[A-Z][a-z]+$/ : /^[a-z]+$/);
      assert.ok(wordlist.includes(word.toLowerCase()), word);
      seen.add(word.toLowerCase());
    }
    assert.ok(number >= 10 && number <= 99);
    assert.equal(bits, Math.log2(2048 ** 6 * 90));
  }
  // 12,000 words drawn from 2048: on average 6 of them are missing.
  assert.ok(seen.size > 2010, `${seen.size} different words`);
  assert.deepEqual(rate(makePhrase().bits), { bits: 72, label: 'Strong' });
});
test('LK-088 phrases of version 1.1.0 count as 24 to the power of 4 times 90 results', async () => {
  for (const phrase of ['fable-Velvet-Umber-Harbor-48', 'lunar-Velvet-Maple-Lunar-29', 'xenon-Cobalt-Dune-Harbor-84', 'tide-Xenon-Umber-Prairie-10']) {
    assert.deepEqual(await rateTyped(phrase), { bits: Math.round(Math.log2(24 ** 4 * 90)), label: 'Very weak' }, phrase);
  }
});
test('LK-088 typed passwords are rated by their words, repeats and rows, never above random ones of that length', async () => {
  const typed = { ['a'.repeat(32)]: 28, 'password': 28, 'Password1!': 28, 'qwertyuiop123': 28, 'correct horse battery staple': 65, 'summer2024': 28, 'abcdefghijklmnop': 28, 'Dragon-Dragon-Dragon': 28, 'letmein letmein letmein': 45 };
  for (const [password, limit] of Object.entries(typed)) assert.ok((await rateTyped(password)).bits < limit, `${password}: ${(await rateTyped(password)).bits} bits`);
  for (let i = 0; i < 200; i++) {
    const { password, bits } = makePassword({ length: 16, symbols: i % 2 === 0 });
    assert.ok((await rateTyped(password)).bits <= bits + 5, password);
    assert.ok((await rateTyped(password)).bits > 45, password);
  }
  // A phrase of the generator that was typed or pasted counts by its words as well.
  const { password, bits } = makePhrase();
  assert.ok((await rateTyped(password)).bits <= Math.round(bits), password);
});
test('LK-088 the rating of a random password comes from its length and its alphabet', () => {
  assert.equal(Math.round(makePassword({ length: 20 }).bits), 129);
  assert.equal(Math.round(makePassword({ length: 20, symbols: false }).bits), 119);
  assert.deepEqual([27, 28, 45, 65, 90].map(bits => rate(bits).label), ['Very weak', 'Weak', 'Fair', 'Strong', 'Excellent']);
});
test('LK-421 100,000 passwords: every character comes as often as the others of its kind at every place, every kind is there, and no password repeats its start', () => {
  const kinds = ['abcdefghijklmnopqrstuvwxyz', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '0123456789', '!@#$%^&*()-_=+[]{};:,.<>?'], rounds = 100000;
  const counts = Array.from({ length: 8 }, () => new Map([...kinds.join('')].map(char => [char, 0])));
  let repeats = 0;
  for (let i = 0; i < rounds; i++) {
    const { password } = makePassword({ length: 8 });
    assert.equal(password.length, 8);
    assert.ok(kinds.every(kind => [...password].some(char => kind.includes(char))), password);
    for (let at = 0; at < 8; at++) counts[at].set(password[at], counts[at].get(password[at]) + 1);
    if (password.slice(4) === password.slice(0, 4) || password.slice(5) === password.slice(0, 3)) repeats++;
  }
  // Of all texts with 8 of the 87 characters, those with every kind have a digit a little more often than one in 8.7.
  const shares = new Map();
  for (const [at, places] of counts.entries()) {
    assert.equal(places.size, 87);
    let chi = 0;
    for (const kind of kinds) {
      const all = [...kind].reduce((sum, char) => sum + places.get(char), 0), expected = all / kind.length;
      chi += [...kind].reduce((sum, char) => sum + (places.get(char) - expected) ** 2 / expected, 0);
      shares.set(kind, [...shares.get(kind) || [], all]);
    }
    // 83 degrees of freedom: a fair generator goes above 170 about once in ten million rounds.
    assert.ok(chi < 170, `place ${at}: ${chi}`);
  }
  // Every kind stands at every place equally often.
  for (const [kind, all] of shares) for (const count of all) assert.ok(Math.abs(count - all.reduce((a, b) => a + b) / 8) < 6 * Math.sqrt(count), `${kind}: ${all}`);
  // By chance 0.15 of 100,000 passwords. With version 1.1.0 it was 277.
  assert.ok(repeats < 6, `${repeats} passwords repeat their start`);
});

// ---- Encryption

const nodeOpen = (payload, password) => {
  const [salt, iv, data] = ['salt', 'iv', 'data'].map(name => Buffer.from(payload[name], 'base64'));
  const cipher = createDecipheriv('aes-256-gcm', pbkdf2Sync(password, salt, 150000, 32, 'sha256'), iv);
  cipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([cipher.update(data.subarray(0, -16)), cipher.final()]).toString();
};
const withoutWebCrypto = async run => {
  Object.defineProperty(globalThis.crypto, 'subtle', { value: undefined, configurable: true });
  try { return await run(); } finally { delete globalThis.crypto.subtle; }
};
for (const [place, around] of [['localhost', run => run()], ['plain HTTP', withoutWebCrypto]]) test(`the key of a password opens backups of 1.1.0 and stores what OpenSSL opens, ${place}`, () => around(async () => {
  assert.equal(Boolean(globalThis.crypto.subtle), place === 'localhost');
  const old = await sealer('pässwort 1', OLD.salt), vault = readVault(old.open(OLD));
  assert.deepEqual(vault.entries.map(entry => [entry.title, entry.password]), [['Bank', 'bank-old'], ['Old phrase', 'fable-Velvet-Umber-Harbor-48']]);
  assert.equal(Buffer.from(vault.files[0].data, 'base64').toString(), 'file content');
  await assert.rejects(async () => (await sealer('pässwort 2', OLD.salt)).open(OLD), { name: 'DecryptError' });
  assert.throws(() => old.open({ ...OLD, data: OLD.data.slice(0, -8) }), { name: 'DecryptError' });
  const text = JSON.stringify({ note: 'ä 漢字 😀', long: 'x'.repeat(70000) }), made = await sealer('master password');
  const [first, second, aside] = [made.seal(text), made.seal(text), await made.sealAside(text)];
  for (const payload of [first, second, aside]) assert.equal(nodeOpen(payload, 'master password'), text);
  assert.equal(new Set([first.iv, second.iv, aside.iv]).size, 3, 'every text needs its own IV');
  assert.equal(made.open(await encryptTextWithSalt(text, 'master password', made.salt)), text);
  assert.notEqual((await sealer('master password')).salt, made.salt);
  assert.equal(nodeOpen(await encryptText(text, 'master password'), 'master password'), text);
}));
async function encryptTextWithSalt(text, password, salt) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', pbkdf2Sync(password, Buffer.from(salt, 'base64'), 150000, 32, 'sha256'), iv);
  return { app: 'localkit-backup', v: 1, salt, iv: iv.toString('base64'), data: Buffer.concat([cipher.update(text, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64') };
}
test('LK-426 signatures are those of OpenSSL, and OpenSSL accepts them', async () => {
  for (let i = 0; i < 5; i++) {
    const { publicKey, privateKey } = await ed25519Keys(), message = `message ${i} ä`;
    const signature = Buffer.from(await ed25519Sign(privateKey, message));
    const key = createPrivateKey({ key: Buffer.from(privateKey), format: 'der', type: 'pkcs8' });
    assert.deepEqual(signature, sign(null, Buffer.from(message), key));
    assert.ok(verify(null, Buffer.from(message), createPublicKey(key), signature));
    assert.ok(await ed25519Verify(publicKey, signature, message));
    assert.ok(!(await ed25519Verify(publicKey, signature, message + '!')));
  }
  const vault = readVault((await sealer('pässwort 1', OLD.salt)).open(OLD));
  assert.ok(await ed25519Verify(Buffer.from(vault.keys[0].publicKey, 'base64'), Buffer.from(OLD_SIGNATURE, 'base64'), 'hello'));
});

// ---- What a vault holds

const entry = (id, values = {}) => ({ id, title: id, username: '', password: '', url: '', category: '', notes: '', totpSecret: '', ...values });
const vaultOf = (entries, others = {}) => ({ label: 'Mine', entries, files: [], keys: [], ...others });
const titles = vault => vault.entries.map(item => item.title);

test('LK-090 only the text of a vault is a vault', () => {
  assert.throws(() => readVault('{"localkit:favorites":"[]","localkit:vault-suite-blob":"{}"}'), { name: 'NotAVault', message: /profile backup from Settings/ });
  for (const text of ['{}', '[]', 'null', '"text"', '{"entries":{}}']) assert.throws(() => readVault(text), NotAVault, text);
  assert.throws(() => readVault('{"entries":'), SyntaxError);
  const vault = readVault('{"entries":[{"id":"a","title":5},{"title":"no id"},null,{"id":"a","password":null}],"files":"x","later":1}');
  assert.deepEqual(vault, { label: '', later: 1, seen: {}, files: [], keys: [], entries: [entry('a', { title: '5' }), entry('entries-1', { title: 'no id' }), entry('a-2', { title: '' })] });
});
test('LK-089 entries that two tabs add, change and delete are all kept', () => {
  const base = vaultOf([entry('mail'), entry('bank')]);
  const added = mergeVaults(base, vaultOf([entry('from B'), ...base.entries]), vaultOf([entry('from A'), ...base.entries]));
  assert.deepEqual(titles(added), ['from A', 'from B', 'mail', 'bank']);
  // Two fields of the same entry
  const both = mergeVaults(base, withEntry(base, 'bank', { username: 'ada' }), withEntry(base, 'bank', { url: 'https://x' }));
  assert.deepEqual(both.entries[1], entry('bank', { username: 'ada', url: 'https://x' }));
  // Deleted in one tab
  const without = vaultOf([base.entries[0]]);
  assert.deepEqual(titles(mergeVaults(base, without, vaultOf([entry('new'), ...base.entries]))), ['new', 'mail']);
  assert.deepEqual(titles(mergeVaults(base, vaultOf([entry('new'), ...base.entries]), without)), ['new', 'mail']);
  // Deleted in one tab and changed in the other: the change stays.
  const changed = withEntry(base, 'bank', { password: 'new' });
  assert.equal(mergeVaults(base, without, changed).entries[1].password, 'new');
  assert.equal(mergeVaults(base, changed, without).entries[1].password, 'new');
  // Files and keys
  const file = { id: 'f', name: 'a.txt', type: '', data: 'eA==' }, key = { id: 'k', name: 'Key' };
  const parts = mergeVaults(base, { ...base, files: [file] }, { ...base, keys: [key], label: 'Other' });
  assert.deepEqual([parts.files, parts.keys, parts.label], [[file], [key], 'Other']);
});
test('LK-089 when two tabs change the same field, neither text is lost', () => {
  const base = vaultOf([entry('bank', { password: 'old', notes: 'one two' })]);
  const joined = mergeVaults(base, withEntry(base, 'bank', { password: 'from B', notes: 'zero one two' }), withEntry(base, 'bank', { password: 'from A', notes: 'one two three' }));
  assert.equal(joined.entries[0].password, 'from A');
  assert.equal(joined.entries[0].notes, 'zero one two three\nPassword from another tab: from B');
  // The other tab takes this over unchanged.
  const before = withEntry(base, 'bank', { password: 'from B', notes: 'zero one two' });
  assert.deepEqual(mergeVaults(before, joined, before), joined);
});
test('LK-089 undo takes back the own step and leaves alone what another tab has done since then', () => {
  const base = vaultOf([entry('mail'), entry('bank', { password: 'old' })]);
  const step = withEntry(base, 'bank', { password: 'new' });
  const now = mergeVaults(base, vaultOf([entry('from B'), ...base.entries]), step);
  const undone = mergeVaults(step, now, base, true);
  assert.deepEqual([titles(undone), undone.entries[2].password], [['from B', 'mail', 'bank'], 'old']);
  assert.deepEqual(mergeVaults(step, step, base, true), base);
  // Undo of a deletion puts the entry back in its place.
  const three = vaultOf([entry('a'), entry('b'), entry('c')]), less = vaultOf([three.entries[0], three.entries[2]]);
  assert.deepEqual(titles(mergeVaults(less, vaultOf([entry('new'), ...less.entries]), three, true)), ['new', 'a', 'b', 'c']);
  // The other tab has changed the same field since then.
  const later = withEntry(step, 'bank', { password: 'from B' });
  assert.equal(mergeVaults(step, later, base, true).entries[1].password, 'from B');
});
test('changing one entry shares all others and can remove a field', () => {
  const base = vaultOf([entry('mail'), entry('bank', { generated: { password: 'x', bits: 5 } })]);
  const next = withEntry(base, 'bank', { password: 'typed', generated: undefined });
  assert.equal(next.entries[0], base.entries[0]);
  assert.deepEqual(next.entries[1], entry('bank', { password: 'typed' }));
  assert.equal(base.entries[1].password, '');
});
test('a vault says how much of the work of each tab it holds, and keeps the 50 tabs that stored last', () => {
  let vault = withSeen(withSeen(vaultOf([entry('mail')]), 'a', 1), 'b', 7);
  vault = withSeen(vault, 'a', 2);
  assert.deepEqual(Object.entries(vault.seen), [['b', 7], ['a', 2]]);
  assert.ok(sameVault(vault, vaultOf([entry('mail')])) && !sameVault(vault, vaultOf([entry('bank')])));
  for (let i = 0; i < 49; i++) vault = withSeen(vault, `tab ${i}`, 1);
  assert.deepEqual([Object.keys(vault.seen).length, vault.seen.a, vault.seen.b], [50, 2, undefined]);
  assert.deepEqual(readVault(JSON.stringify({ entries: [], seen: { a: 3, b: 'x', c: null } })).seen, { a: 3 });
  assert.deepEqual(readVault('{"entries":[],"seen":[]}').seen, {});
});
test('LK-089 a tab adds again exactly those of its steps that a stored vault does not hold', () => {
  const states = [withSeen(vaultOf([entry('bank', { username: 'step 0' })]), 'a', 0)], steps = [];
  for (let count = 1; count <= 4; count++) {
    states.push(withSeen(withEntry(states[count - 1], 'bank', { username: `step ${count}` }), 'a', count));
    steps.push({ count, from: states[count - 1], to: states[count] });
  }
  // Another tab has stored its own change on top of each of these states.
  for (const [held, state] of states.entries()) {
    const theirs = withSeen(withEntry(state, 'bank', { url: 'https://b' }), 'b', 1);
    const joined = withSteps(theirs, 'a', steps);
    assert.deepEqual(joined.entries, [entry('bank', { username: 'step 4', url: 'https://b' })], `held ${held}`);
    if (held === 4) assert.equal(joined, theirs);
  }
  // Version 1.1.0 does not know `seen` and stores what it had when it was unlocked.
  assert.equal(withSteps(vaultOf([entry('bank', { username: 'step 0' })]), 'a', steps).entries[0].username, 'step 4');
});
test('a step with only its changes does the same as the whole step', () => {
  const many = (...titles) => vaultOf(titles.map((title) => entry(title)));
  const from = many('a', 'b', 'c', 'd'), later = withEntry(many('a', 'b', 'c', 'd', 'theirs'), 'd', { url: 'https://d' });
  const changed = withEntry(from, 'b', { username: 'ada' });
  for (const to of [changed, many('a', 'b', 'd'), many('a', 'b', 'c', 'd', 'e'), many('e', 'a', 'b', 'c', 'd'), { ...from, label: 'Home' }, { ...changed, files: [{ id: 'f', name: 'f', type: '', data: 'QQ==' }] }]) {
    const step = { count: 1, from, to }, small = onlyChanges(step);
    assert.ok(small.from.entries.length <= 1 && small.to.entries.length <= 2);
    for (const now of [from, later]) assert.deepEqual(withSteps(now, 'a', [small]), withSteps(now, 'a', [step]));
  }
});
