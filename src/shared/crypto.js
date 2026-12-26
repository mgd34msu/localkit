// Hashes, HMAC, PBKDF2, scrypt, AES and Ed25519 for every page. Browsers offer Web Crypto only on localhost and
// HTTPS. Over plain HTTP the bundled @noble packages and password-keys.js return the same bytes.
import { nextTurn } from './turns.js';

// Web Crypto, or undefined over plain HTTP.
export const webCrypto = () => globalThis.crypto?.subtle;
// For code that has no replacement here. Its own message would be about a missing property.
export function requireWebCrypto() {
  if (!webCrypto()) throw new Error('This needs localhost or HTTPS.');
  return webCrypto();
}

// Thrown when data cannot be decrypted, so that callers can tell a wrong password from other errors.
export class DecryptError extends Error {
  name = 'DecryptError';
}
const cannotDecrypt = () => new DecryptError('Wrong key or IV, or the data was changed.');

const bytesFrom = value => typeof value === 'string' ? new TextEncoder().encode(value) : value instanceof Uint8Array ? value : new Uint8Array(value);
const nobleHash = async algorithm => {
  if (algorithm === 'SHA-1') return (await import('@noble/hashes/legacy.js')).sha1;
  const hash = { 'SHA-256': 'sha256', 'SHA-384': 'sha384', 'SHA-512': 'sha512' }[algorithm];
  if (!hash) throw new Error(`Unknown hash algorithm ${algorithm}.`);
  return (await import('@noble/hashes/sha2.js'))[hash];
};

// Algorithms: SHA-1, SHA-256, SHA-384, SHA-512. Input: bytes or text. All functions return a Uint8Array.
export async function digest(algorithm, data) {
  const bytes = bytesFrom(data);
  if (webCrypto()) return new Uint8Array(await webCrypto().digest(algorithm, bytes));
  const hash = (await nobleHash(algorithm)).create();
  for (let i = 0; i < bytes.length; i += 1 << 24) {
    if (i) await nextTurn();
    hash.update(bytes.subarray(i, i + (1 << 24)));
  }
  return hash.digest();
}

export async function hmac(algorithm, key, data) {
  const secret = bytesFrom(key), bytes = bytesFrom(data);
  // Web Crypto refuses an empty key.
  if (webCrypto() && secret.length) {
    const imported = await webCrypto().importKey('raw', secret, { name: 'HMAC', hash: algorithm }, false, ['sign']);
    return new Uint8Array(await webCrypto().sign('HMAC', imported, bytes));
  }
  const { hmac: compute } = await import('@noble/hashes/hmac.js');
  return compute(await nobleHash(algorithm), secret, bytes);
}

export async function pbkdf2(password, salt, { iterations, length = 32, algorithm = 'SHA-256' }) {
  const secret = bytesFrom(password), saltBytes = bytesFrom(salt);
  if (webCrypto()) {
    const material = await webCrypto().importKey('raw', secret, 'PBKDF2', false, ['deriveBits']);
    return new Uint8Array(await webCrypto().deriveBits({ name: 'PBKDF2', salt: saltBytes, iterations, hash: algorithm }, material, length * 8));
  }
  if (algorithm === 'SHA-256' && length === 32) {
    const key = await rounds(({ pbkdf2Rounds }) => pbkdf2Rounds(secret, saltBytes, iterations));
    if (key) return key;
  }
  const { pbkdf2Async } = await import('@noble/hashes/pbkdf2.js');
  return pbkdf2Async(await nobleHash(algorithm), secret, saltBytes, { c: iterations, dkLen: length });
}
// Browsers offer no scrypt at all. The key has 32 bytes, and `cost` is a power of two.
export async function scrypt(password, salt, { cost, blockSize, parallel }) {
  const secret = bytesFrom(password), key = await rounds(({ scryptRounds }) => scryptRounds(secret, salt, { cost, blockSize, parallel }));
  if (key) return key;
  const { scryptAsync } = await import('@noble/hashes/scrypt.js');
  return scryptAsync(secret, salt, { N: cost, r: blockSize, p: parallel, dkLen: 32 });
}
// The slow part in WebAssembly, or null where the browser cannot do that. JavaScript makes the same key then.
async function rounds(make) {
  const parts = await import('./password-keys.js');
  try { return await make(parts); } catch { return null; }
}

function checkAes(mode, key, iv) {
  if (!['AES-GCM', 'AES-CBC', 'AES-CTR'].includes(mode)) throw new Error(`Unknown cipher mode ${mode}.`);
  if (![16, 24, 32].includes(key.length)) throw new Error(`The key is ${key.length} ${key.length === 1 ? 'byte' : 'bytes'}; AES needs 16, 24, or 32 bytes.`);
  if (mode !== 'AES-GCM' && iv.length !== 16) throw new Error(`The IV is ${iv.length} ${iv.length === 1 ? 'byte' : 'bytes'}; ${mode} needs 16 bytes (32 hex characters).`);
  if (!iv.length) throw new Error('AES-GCM needs an IV, usually 12 bytes.');
}
const aesParams = (mode, iv) => mode === 'AES-CTR' ? { name: mode, counter: iv, length: 128 } : { name: mode, iv };
// Chromium's Web Crypto has no 24-byte keys.
const nativeAes = key => key.length === 24 ? undefined : webCrypto();
async function nobleAes(mode, key, iv) {
  if (mode === 'AES-GCM' && iv.length < 8) throw new Error('An IV shorter than 8 bytes works only on localhost or HTTPS and not with 192-bit keys.');
  const { gcm, cbc, ctr } = await import('@noble/ciphers/aes.js');
  return { 'AES-GCM': gcm, 'AES-CBC': cbc, 'AES-CTR': ctr }[mode](key, iv);
}

// Modes: AES-GCM (16-byte tag at the end), AES-CBC (PKCS#7 padding) and AES-CTR (128-bit counter).
export async function aesEncrypt(mode, key, iv, data) {
  checkAes(mode, key, iv);
  const bytes = bytesFrom(data), subtle = nativeAes(key);
  if (!subtle) return (await nobleAes(mode, key, iv)).encrypt(bytes);
  return new Uint8Array(await subtle.encrypt(aesParams(mode, iv), await subtle.importKey('raw', key, mode, false, ['encrypt']), bytes));
}
export async function aesDecrypt(mode, key, iv, data) {
  checkAes(mode, key, iv);
  const bytes = bytesFrom(data), subtle = nativeAes(key);
  if (!subtle) {
    const cipher = await nobleAes(mode, key, iv);
    try { return cipher.decrypt(bytes); } catch { throw cannotDecrypt(); }
  }
  const imported = await subtle.importKey('raw', key, mode, false, ['decrypt']);
  try { return new Uint8Array(await subtle.decrypt(aesParams(mode, iv), imported, bytes)); }
  catch { throw cannotDecrypt(); }
}

// AES key wrap (RFC 3394).
export async function aesWrapKey(key, data) {
  if (data.length < 16 || data.length % 8) throw new Error('The key to wrap must be at least 16 bytes long and a multiple of 8 bytes.');
  const { aeskw } = await import('@noble/ciphers/aes.js');
  return aeskw(key).encrypt(data);
}
export async function aesUnwrapKey(key, data) {
  if (data.length < 24 || data.length % 8) throw new Error('The wrapped key must be at least 24 bytes long and a multiple of 8 bytes.');
  const { aeskw } = await import('@noble/ciphers/aes.js');
  try { return aeskw(key).decrypt(data); } catch { throw new DecryptError('Wrong key, or the data was changed.'); }
}

// Ed25519 with the key forms that Web Crypto exports: 32 raw bytes for the public key, PKCS#8 for the private key.
const pkcs8Start = Uint8Array.of(48, 46, 2, 1, 0, 48, 5, 6, 3, 43, 101, 112, 4, 34, 4, 32);
function ed25519Seed(privateKey) {
  for (let i = 0; i + 36 <= privateKey.length; i++) {
    if (privateKey[i] === 4 && privateKey[i + 1] === 34 && privateKey[i + 2] === 4 && privateKey[i + 3] === 32) return privateKey.slice(i + 4, i + 36);
  }
  throw new Error('That is not an Ed25519 private key.');
}
export async function ed25519Keys() {
  const { ed25519 } = await import('@noble/curves/ed25519.js');
  const seed = crypto.getRandomValues(new Uint8Array(32));
  return { publicKey: ed25519.getPublicKey(seed), privateKey: Uint8Array.from([...pkcs8Start, ...seed]) };
}
export async function ed25519Sign(privateKey, data) {
  const { ed25519 } = await import('@noble/curves/ed25519.js');
  return ed25519.sign(bytesFrom(data), ed25519Seed(privateKey));
}
export async function ed25519Verify(publicKey, signature, data) {
  const { ed25519 } = await import('@noble/curves/ed25519.js');
  return signature.length === 64 && ed25519.verify(signature, bytesFrom(data), publicKey, { zip215: false });
}
