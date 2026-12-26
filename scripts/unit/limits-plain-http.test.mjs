// Keys and signatures on a page without Web Crypto, compared with OpenSSL through node:crypto
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPrivateKey, createPublicKey, generateKeyPairSync, pbkdf2Sync, privateDecrypt, publicEncrypt, randomBytes, scryptSync, sign, X509Certificate } from 'node:crypto';
import { pbkdf2, scrypt } from '../../src/shared/crypto.js';
import { pbkdf2Rounds, scryptRounds } from '../../src/shared/password-keys.js';
import { newRsaKey, numberOf, rsaPublicKey, rsaSign, rsaVerify } from '../../src/shared/rsa.js';
import { toPem } from '../../src/shared/certificates.js';

const hex = (bytes) => Buffer.from(bytes).toString('hex');
const random = (length) => new Uint8Array(randomBytes(length));
async function without(owner, name, run) {
  const own = Object.getOwnPropertyDescriptor(owner, name);
  Object.defineProperty(owner, name, { value: undefined, configurable: true, writable: true });
  try { return await run(); } finally { if (own) Object.defineProperty(owner, name, own); else delete owner[name]; }
}
const plainHttp = (run) => without(globalThis.crypto, 'subtle', run);

// The first test, because the module for PBKDF2 stays once it was made.
test('a browser without WebAssembly makes the same keys', async () => {
  const salt = random(16), settings = { cost: 1024, blockSize: 8, parallel: 2 };
  const both = async () => [hex(await pbkdf2('pässwörd', salt, { iterations: 1500 })), hex(await scrypt('pässwörd', salt, settings))];
  const right = [hex(pbkdf2Sync('pässwörd', salt, 1500, 32, 'sha256')), hex(scryptSync('pässwörd', salt, 32, { N: 1024, r: 8, p: 2 }))];
  await plainHttp(() => without(globalThis, 'WebAssembly', async () => {
    await assert.rejects(pbkdf2Rounds(new Uint8Array(1), salt, 2));
    await assert.rejects(scryptRounds(new Uint8Array(1), salt, settings));
    assert.deepEqual(await both(), right);
  }));
  assert.deepEqual(await plainHttp(both), right);
  assert.deepEqual(await both(), right);
});

test('PBKDF2 in WebAssembly makes the keys of OpenSSL, also several at the same time', async () => {
  // Around the lengths at which the key and the salt take another block
  const cases = [[0, 0, 1], [1, 1, 2], [8, 16, 3], [55, 51, 40], [63, 52, 41], [64, 60, 500], [65, 64, 501], [200, 300, 20001]].map(([key, salt, rounds]) => [random(key), random(salt), rounds]);
  const right = cases.map(([key, salt, rounds]) => hex(pbkdf2Sync(key, salt, rounds, 32, 'sha256')));
  for (const [i, given] of cases.entries()) assert.equal(hex(await pbkdf2Rounds(...given)), right[i], String(given.map((part) => part.length ?? part)));
  assert.deepEqual((await Promise.all(cases.map((given) => pbkdf2Rounds(...given)))).map(hex), right);
});

test('scrypt in WebAssembly makes the keys of OpenSSL', async () => {
  // The first is a test vector of RFC 7914, cut to 32 bytes.
  assert.equal(hex(await scryptRounds(new Uint8Array(0), new Uint8Array(0), { cost: 16, blockSize: 1, parallel: 1 })), '77d6576238657b203b19ca42c18a0497f16b4844e3074ae8dfdffa3fede21442');
  for (const [cost, blockSize, parallel] of [[2, 1, 1], [128, 3, 2], [1024, 8, 1], [512, 16, 3]]) {
    const password = random(13), salt = random(16);
    assert.equal(hex(await scryptRounds(password, salt, { cost, blockSize, parallel })), hex(scryptSync(password, salt, 32, { N: cost, r: blockSize, p: parallel })), `${cost} ${blockSize} ${parallel}`);
  }
});

const message = new TextEncoder().encode('Grüße');
test('new RSA keys are complete, and OpenSSL reads and uses them', () => {
  for (const bits of [2048, 2048, 2048, 3072]) {
    const { publicKey, privateKey } = newRsaKey(bits);
    const secret = createPrivateKey({ key: Buffer.from(privateKey), format: 'der', type: 'pkcs8' }), open = createPublicKey({ key: Buffer.from(publicKey), format: 'der', type: 'spki' });
    assert.deepEqual(secret.asymmetricKeyDetails, { modulusLength: bits, publicExponent: 65537n });
    assert.equal(hex(secret.export({ format: 'der', type: 'pkcs8' })), hex(privateKey));
    assert.equal(hex(createPublicKey(secret).export({ format: 'der', type: 'spki' })), hex(publicKey));
    assert.equal(privateDecrypt(secret, publicEncrypt(open, Buffer.from('for the owner'))).toString(), 'for the owner');
    // The two primes have half the length each and are far apart.
    const [p, q] = ['p', 'q'].map((name) => numberOf(Buffer.from(secret.export({ format: 'jwk' })[name], 'base64url')));
    assert.ok(p > q && p - q > 1n << BigInt(bits / 2 - 100));
    assert.equal(q.toString(2).length, bits / 2);
  }
});

test('RSA signatures are those of OpenSSL, for keys of any length', () => {
  for (const [modulusLength, publicExponent] of [[1024, 65537], [2048, 65537], [2047, 3], [3000, 17]]) {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength, publicExponent });
    const [open, secret] = [publicKey.export({ format: 'der', type: 'spki' }), privateKey.export({ format: 'der', type: 'pkcs8' })];
    const own = rsaSign(secret, message);
    assert.equal(hex(own), hex(sign('sha256', message, privateKey)));
    assert.equal(rsaVerify(open, own, message), true);
    assert.equal(rsaVerify(open, own, message.slice(1)), false);
    const changed = own.slice(); changed[7] ^= 4;
    for (const wrong of [changed, own.slice(1), new Uint8Array(own.length), new Uint8Array(own.length).fill(255), new Uint8Array(0)]) assert.equal(rsaVerify(open, wrong, message), false);
    const { n, e } = publicKey.export({ format: 'jwk' });
    assert.equal(hex(rsaPublicKey(...[n, e].map((value) => numberOf(Buffer.from(value, 'base64url'))))), hex(open));
  }
  // A key with a changed number signs nothing, because such a signature could give the key away.
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 1024 }), damaged = privateKey.export({ format: 'der', type: 'pkcs8' });
  damaged[damaged.length - 20] ^= 1;
  assert.throws(() => rsaSign(damaged, message), /RSA key is damaged/);
});

test('files of RSA keys and certificates end their lines as other programs of this kind do', async () => {
  const { tools } = await import('../../src/tools/security.js'), { tools: developer } = await import('../../src/tools/developer.js');
  const form = { commonName: 'nas.lan', organization: '', sans: 'nas.lan', bits: '2048', days: 30, isCa: false };
  for (const id of ['self-signed-certificate', 'csr-generator']) {
    const { text, files } = await tools[id].run(form, {});
    for (const [name, content] of [['text', text], ...await Promise.all(files.map(async (file) => [file.name, await file.blob.text()]))]) {
      assert.doesNotMatch(content, /\r/, `${id} ${name}`);
      assert.match(content, /^-----BEGIN [A-Z ]+-----\n[\s\S]+\n-----END [A-Z ]+-----\n$/, `${id} ${name}`);
    }
    if (id === 'self-signed-certificate') assert.ok(new X509Certificate(text).checkPrivateKey(createPrivateKey(await files[1].blob.text())));
  }
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 }), jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'a' };
  const { text } = await developer['jwks-viewer'].run({ input: JSON.stringify({ keys: [jwk] }), mode: 'RSA JWK to PEM (first key)' }, {});
  assert.equal(text, publicKey.export({ format: 'pem', type: 'spki' }));
  assert.equal(toPem('PUBLIC KEY', publicKey.export({ format: 'der', type: 'spki' })), text);
});
