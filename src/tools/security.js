import { text, field, number, files, choice, toggle, tool, asHex, fromBase64, readBase64, fromHex, toBase64, base64url, bytesOf, requireFile, download, decoder, utf8, pretty, randomInt, randomText, lines, asSecret, usedWith, freshField, uncertainField } from './schema.js';
import { packageFiles } from './files.js';
import { parseJSON, stringifyJSON } from '../shared/numbers.js';
import { isMissingPart, loadProblem, workerProblem } from '../shared/loading.js';
import { aesDecrypt, aesEncrypt, aesUnwrapKey, aesWrapKey, requireWebCrypto } from '../shared/crypto.js';

// These parts load with the first run that uses them, because every page loads this file.
let derLabel, pemBlocks, pemBytes, readCertificate, readCertificateFile, sortChain, pem;
const needCertificates = async () => { ({ derLabel, pemBlocks, pemBytes, readCertificate, readCertificateFile, sortChain, toPem: pem } = await import('../shared/certificates.js')); };
let readHostName, readIPv4, readIPv6;
const needReaders = async () => { ({ readHostName, readIPv4, readIPv6 } = await import('../shared/readers.js')); };
let readRecoveryPhrase;
const needRecoveryPhrase = async () => { ({ readRecoveryPhrase } = await import('../shared/recovery-phrase.js')); };
let pdfText;
const needPdfText = async () => { ({ pdfText } = await import('../shared/pdf-text.js')); };

export const tools = {};
const tokenField = asSecret(text('token', 'JWT'));
const secretField = field('secret', 'Secret', '', 'password');
const random = count => crypto.getRandomValues(new Uint8Array(count));
const alphabetSets = {
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', lower: 'abcdefghijklmnopqrstuvwxyz', digits: '0123456789', symbols: '!@#$%^&*()-_=+[]{}:,.?',
};
const gen = (alphabet, length) => Array.from({ length }, () => alphabet[randomInt(alphabet.length)]).join('');
const countField = number('count', 'Quantity', 5, { min: 1, max: 100 });
const lengthField = number('length', 'Length', 24, { min: 1, max: 4096 });
tools['password-generator'] = tool('Generate strong random passwords using the selected character classes.', [{ ...lengthField, value: 24, min: 4, max: 128 }, countField, toggle('upper', 'Uppercase letters', true), toggle('lower', 'Lowercase letters', true), toggle('digits', 'Numbers', true), toggle('symbols', 'Symbols', true), toggle('ambiguous', 'Exclude ambiguous characters')], ({ length, count, ambiguous, ...sets }) => {
  const enabled = Object.entries(alphabetSets).filter(([id]) => sets[id]).map(([, alphabet]) => ambiguous ? alphabet.replace(/[0O1lI]/g, '') : alphabet);
  if (!enabled.length || length < enabled.length) throw new Error('Enable at least one character class and choose enough characters.');
  const alphabet = enabled.join('');
  return { stats: { Characters: length, 'Alphabet size': alphabet.length }, text: Array.from({ length: count }, () => randomText(enabled, length)).join('\n') };
}, { secret: true, action: 'Generate passwords' });
tools['passphrase-generator'] = tool('Generate a passphrase from randomly selected words.', [number('count', 'Words', 7, { min: 3, max: 30 }), field('separator', 'Separator', '-')], async ({ count, separator }) => {
  const { wordlist } = await import('@scure/bip39/wordlists/english.js');
  return { stats: { Words: count, 'Random bits': 11 * count }, text: Array.from({ length: count }, () => wordlist[randomInt(wordlist.length)]).join(separator) };
}, { secret: true });
tools['random-string'] = tool('Generate random strings of any length from letters, digits or your own set of characters.', [lengthField, field('alphabet', 'Alphabet', 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'), countField], ({ length, alphabet, count }) => {
  const chars = [...new Set(alphabet)];
  if (chars.length < 2) throw new Error('Enter at least two different characters.');
  return Array.from({ length: count }, () => gen(chars, length)).join('\n');
}, { secret: true });
tools['pin-generator'] = tool('Generate secure random numeric PINs, including leading zeroes.', [{ ...lengthField, value: 6, max: 30 }, countField], ({ length, count }) => Array.from({ length: count }, () => gen(alphabetSets.digits, length)).join('\n'), { secret: true });
for (const [id, format, about] of [
  ['random-hex', 'Hex', 'Generate random bytes and write them as a hex string, like openssl rand -hex.'],
  ['random-base64', 'Base64', 'Generate random bytes and write them as Base64, for encryption keys and salts.'],
  ['secret-generator', 'Base64URL', 'Generate a random secret for an app or a signing key, as Base64URL, hex or Base64.'],
]) {
  tools[id] = tool(about, [number('count', 'Random bytes', 32, { min: 1, max: 4096 }), choice('format', 'Encoding', ['Hex', 'Base64', 'Base64URL'], format)], ({ count, format }) => {
    const bytes = random(count);
    return { stats: { Bytes: count, 'Random bits': count * 8 }, text: format === 'Hex' ? asHex(bytes) : format === 'Base64' ? toBase64(bytes) : base64url(bytes) };
  }, { secret: true });
}

async function hashFunctions() {
  const [{ sha224, sha256, sha384, sha512 }, { sha1, md5 }, { hmac }, { sha3_256, sha3_512 }] = await Promise.all([
    import('@noble/hashes/sha2.js'), import('@noble/hashes/legacy.js'), import('@noble/hashes/hmac.js'), import('@noble/hashes/sha3.js'),
  ]);
  return { hashes: { 'SHA-256': sha256, 'SHA-512': sha512, 'SHA-384': sha384, 'SHA-224': sha224, 'SHA-1': sha1, MD5: md5, 'SHA3-256': sha3_256, 'SHA3-512': sha3_512 }, hmac };
}
for (const [id, about] of Object.entries({
  'hash-generator': 'Compute the MD5, SHA-1, SHA-256, SHA-512 or SHA-3 hash of a text, or an HMAC with a secret.',
  'file-hash': 'Compute the SHA-256, MD5, SHA-1 or another checksum of a file and compare it with an expected one.',
})) {
  tools[id] = tool(about, [id === 'file-hash' ? files() : text(), choice('algorithm', 'Algorithm', ['SHA-256', 'SHA-512', 'SHA-384', 'SHA-224', 'SHA-1', 'MD5', 'SHA3-256', 'SHA3-512']), { ...secretField, optional: true }, field('expected', 'Expected hex digest (optional)')], async ({ files, input, algorithm, secret, expected }) => {
    const { hashes, hmac } = await hashFunctions();
    const engine = secret ? hmac.create(hashes[algorithm], utf8(secret)) : hashes[algorithm].create();
    if (id === 'file-hash') {
      const reader = requireFile(files).stream().getReader();
      try { for (let part = await reader.read(); !part.done; part = await reader.read()) engine.update(part.value); } finally { reader.releaseLock(); }
    } else engine.update(utf8(input));
    const digest = asHex(engine.digest());
    return { text: digest, stats: { Algorithm: (secret ? 'HMAC-' : '') + algorithm, ...(expected ? { Matches: digest === expected.trim().toLowerCase() ? 'Yes' : 'No' } : {}) } };
  });
}
const jwtAlgs = { HS256: 'SHA-256', HS384: 'SHA-384', HS512: 'SHA-512' };
async function jwtSignature(algorithm, message, secret) {
  if (!Object.hasOwn(jwtAlgs, algorithm)) throw new Error('Verification supports HMAC SHA-256, SHA-384 and SHA-512.');
  const { hmac, hashes } = await hashFunctions();
  return base64url(hmac(hashes[jwtAlgs[algorithm]], utf8(secret), utf8(message)));
}
// The three parts of a token, and what the first two say. It may be copied with the word "Bearer" and with line breaks.
function readToken(token) {
  const parts = token.trim().replace(/^(?:Authorization:\s*)?Bearer\s+/i, '').replace(/\s+/g, '').split('.');
  if (parts.length !== 3) throw new Error('Enter a compact JWT with three parts.');
  const [header, payload] = ['first', 'second'].map((name, i) => {
    try { return parseJSON(decoder.decode(fromBase64(parts[i]))); } catch { throw new Error(`This is not a JWT: its ${name} part is not readable.`); }
  });
  if (!header || typeof header !== 'object' || Array.isArray(header)) throw new Error('This is not a JWT: its first part does not name an algorithm.');
  return { parts, header, payload };
}
for (const [id, about] of Object.entries({
  'jwt-decoder': 'Decode the header and the claims of a JSON Web Token (JWT) and optionally check its HMAC signature.',
  'jwt-inspect': 'Look into a JWT: header, claims and expiry, with an optional check of its HMAC signature.',
})) {
  tools[id] = tool(about, [tokenField, { ...secretField, label: 'Verification secret (optional)', optional: true }], async ({ token, secret }) => {
    const { parts, header, payload } = readToken(token);
    const stats = { Algorithm: header.alg || 'Unknown', Signature: 'Unverified' };
    if (['number', 'bigint'].includes(typeof payload?.exp)) {
      const expires = Number(payload.exp) * 1000;
      stats.Expired = expires <= Date.now() ? 'Yes' : 'No';
      const date = new Date(expires);
      if (Number.isFinite(+date)) stats.Expires = date.toISOString();
    }
    if (secret) {
      const expected = await jwtSignature(header.alg, parts.slice(0, 2).join('.'), secret);
      let different = expected.length ^ parts[2].length;
      for (let i = 0; i < expected.length; i++) different |= expected.charCodeAt(i) ^ (parts[2].charCodeAt(i) || 0);
      stats.Signature = different === 0 ? 'Valid' : 'Invalid';
    }
    const { addRepeatedNote } = await import('../shared/repeated-keys.js'), [first, second] = parts.slice(0, 2).map(part => decoder.decode(fromBase64(part)));
    return addRepeatedNote(addRepeatedNote({ stats, text: pretty({ header, payload }) }, second, { label: 'Claims: ' }), first, { label: 'Header: ' });
  });
}
tools['jwt-generator'] = tool('Create a JWT signed locally with an HMAC secret.', [text('payload', 'JSON claims', '{"sub":"local-user"}'), secretField, choice('algorithm', 'Algorithm', Object.keys(jwtAlgs)), number('expires', 'Expires in minutes (0 to use claims as given)', 60, { min: 0 })], async ({ payload, secret, algorithm, expires }) => {
  if (secret.length < 32) throw new Error('Use a random secret with at least 32 characters.');
  let claims;
  try { claims = parseJSON(payload); } catch (error) { throw error instanceof SyntaxError ? new Error('The claims are not valid JSON. ' + error.message) : error; }
  if (!claims || typeof claims !== 'object' || Array.isArray(claims)) throw new Error('Enter a JSON object for the claims.');
  if (expires) claims.exp = Math.floor(Date.now() / 1000) + expires * 60;
  const content = [base64url(utf8(JSON.stringify({ alg: algorithm, typ: 'JWT' }))), base64url(utf8(stringifyJSON(claims)))].join('.');
  return (await import('../shared/repeated-keys.js')).addRepeatedNote(content + '.' + await jwtSignature(algorithm, content, secret), payload);
}, { secret: true });
function base32(secret) {
  const value = secret.replace(/[\s=-]/g, '').toUpperCase();
  if (/[^A-Z2-7]/.test(value) || value.length < 8) throw new Error('Enter a Base32 TOTP secret.');
  const words = [...value].map(char => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char).toString(2).padStart(5, '0')).join('');
  return Uint8Array.from(words.match(/.{8}/g) || [], part => parseInt(part, 2));
}
tools['totp-generator'] = tool('Show the current login code for a two-factor (2FA) secret, like an authenticator app.', [secretField, choice('algorithm', 'Algorithm', ['SHA-1', 'SHA-256', 'SHA-512']), number('period', 'Period (seconds)', 30, { min: 5, max: 300 }), number('digits', 'Digits', 6, { min: 6, max: 8 })], async ({ secret, algorithm, period, digits }) => {
  const { hashes, hmac } = await hashFunctions();
  const now = Math.floor(Date.now() / 1000);
  const counter = new Uint8Array(8);
  new DataView(counter.buffer).setBigUint64(0, BigInt(Math.floor(now / period)));
  const digest = hmac(hashes[algorithm], base32(secret), counter);
  const offset = digest.at(-1) & 15;
  const value = new DataView(digest.buffer, digest.byteOffset, digest.byteLength).getUint32(offset) & 0x7fffffff;
  return { stats: { 'Seconds remaining at generation': period - now % period }, text: String(value % 10 ** digits).padStart(digits, '0') };
}, { secret: true });

const signature = utf8('LocalKit\0v1\0');
function concat(...arrays) {
  const total = new Uint8Array(arrays.reduce((sum, value) => sum + value.length, 0));
  let offset = 0;
  for (const bytes of arrays) { total.set(bytes, offset); offset += bytes.length; }
  return total;
}
async function makeCipher(secret, salt, nonce) {
  const [{ scryptAsync }, { gcm }] = await Promise.all([import('@noble/hashes/scrypt.js'), import('@noble/ciphers/aes.js')]);
  const key = await scryptAsync(utf8(secret), salt, { N: 32768, r: 8, p: 3, dkLen: 32 });
  return gcm(key, nonce, signature);
}
async function lock(payload, secret) {
  if (secret.length < 8) throw new Error('Use a passphrase of at least eight characters.');
  const salt = random(16), nonce = random(12);
  return concat(signature, salt, nonce, (await makeCipher(secret, salt, nonce)).encrypt(payload));
}
const notLocked = 'This input does not have the LocalKit encryption format.';
async function unlock(payload, secret) {
  const offset = signature.length;
  if (payload.length < offset + 44 || signature.some((byte, i) => payload[i] !== byte)) throw new Error(notLocked);
  const cipher = await makeCipher(secret, payload.slice(offset, offset + 16), payload.slice(offset + 16, offset + 28));
  try { return cipher.decrypt(payload.slice(offset + 28)); }
  catch { throw new Error('The passphrase is incorrect or the encrypted data was changed.'); }
}
for (const [id, about] of Object.entries({
  'encrypt-text': 'Lock a message with a passphrase (AES-256-GCM) and get Base64 text to send.',
  'decrypt-text': 'Read a message that LocalKit encrypted as Base64 text, using its passphrase.',
  'encrypt-file': 'Lock a file with a passphrase (AES-256-GCM). LocalKit is needed to open it again.',
  'decrypt-file': 'Open a .lkit file that LocalKit encrypted, using its passphrase.',
})) {
  const encrypt = id.startsWith('encrypt'), fileMode = id.endsWith('file');
  tools[id] = tool(about, [fileMode ? files() : { ...text('input', encrypt ? 'Plaintext' : 'Encrypted Base64'), secret: encrypt }, { ...secretField, label: 'Passphrase' }], async ({ input, files, secret }, { progress }) => {
    const source = fileMode ? requireFile(files) : null;
    if (!secret) throw new Error('Enter the passphrase.');
    progress('Deriving the encryption key…');
    const payload = fileMode ? await bytesOf(source) : encrypt ? utf8(input) : readBase64(input, notLocked);
    const result = await (encrypt ? lock(payload, secret) : unlock(payload, secret));
    if (!fileMode) return encrypt ? toBase64(result) : decoder.decode(result);
    return { files: [download(encrypt ? source.name + '.lkit' : source.name.replace(/\.lkit$/i, '') + (/\.lkit$/i.test(source.name) ? '' : '.decrypted'), result)] };
  }, { secret: !encrypt });
}

const derPrefix = {
  public: Uint8Array.of(48, 42, 48, 5, 6, 3, 43, 101, 112, 3, 33, 0),
  private: Uint8Array.of(48, 46, 2, 1, 0, 48, 5, 6, 3, 43, 101, 112, 4, 34, 4, 32),
};
function uint(value) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
}
const binarySSH = bytes => concat(uint(bytes.length), bytes);
const sshString = value => binarySSH(utf8(value));
async function ed25519Pair() {
  const { ed25519 } = await import('@noble/curves/ed25519.js');
  const secret = random(32);
  return [secret, ed25519.getPublicKey(secret)];
}
tools['ssh-key-generator'] = tool('Generate an Ed25519 key pair for SSH logins and Git, in OpenSSH format.', [field('comment', 'Key comment', 'localkit')], async ({ comment }) => {
  await needCertificates();
  comment = comment.replace(/[\r\n]/g, ' ').trim();
  const [secret, publicKey] = await ed25519Pair();
  const kind = 'ssh-ed25519';
  const pub = concat(sshString(kind), binarySSH(publicKey));
  const check = random(4);
  const privatePayload = concat(check, check, pub, binarySSH(concat(secret, publicKey)), sshString(comment));
  const padding = Uint8Array.from({ length: 8 - privatePayload.length % 8 }, (_, i) => i + 1);
  const payload = concat(utf8('openssh-key-v1\0'), sshString('none'), sshString('none'), sshString(''), uint(1), binarySSH(pub), binarySSH(concat(privatePayload, padding)));
  const exported = kind + ' ' + toBase64(pub) + (comment ? ' ' + comment : '') + '\n';
  return { text: exported, note: 'The private key is exported without a passphrase.', files: [download('id_ed25519', pem('OPENSSH PRIVATE KEY', payload), 'text/plain'), download('id_ed25519.pub', exported, 'text/plain')] };
}, { secret: true });
async function rsa(bits, signal, progress) {
  await needCertificates();
  if (crypto.subtle) {
    const key = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: bits, publicExponent: Uint8Array.of(1, 0, 1), hash: 'SHA-256' }, true, ['sign', 'verify']);
    return [pem('PUBLIC KEY', new Uint8Array(await crypto.subtle.exportKey('spki', key.publicKey))), pem('PRIVATE KEY', new Uint8Array(await crypto.subtle.exportKey('pkcs8', key.privateKey)))];
  }
  progress?.('Making the RSA key. Over plain HTTP this can take several minutes. Through localhost or HTTPS it takes about a second.');
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./rsa-worker.js', import.meta.url), { type: 'module' });
    const timer = setTimeout(() => finish(new Error('Key generation took longer than 15 minutes. Choose a smaller key, or open LocalKit through localhost or HTTPS, where it takes about a second.')), 900000);
    const abort = () => finish(new Error('Key generation was cancelled.'));
    function finish(error, output) {
      worker.terminate();
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve(output);
    }
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener('abort', abort, { once: true });
    worker.onerror = event => finish(workerProblem(event, 'The part that makes RSA keys'));
    worker.onmessage = ({ data }) => finish(data.error && new Error(data.error), data.output);
    worker.postMessage(bits);
  });
}
for (const [id, about] of Object.entries({
  'key-pair-generator': 'Generate a public and a private key as PEM files, Ed25519 at first, or RSA.',
  'rsa-key-generator': 'Generate an RSA key pair of 2048, 3072 or 4096 bits as PEM files.',
})) {
  tools[id] = tool(about, [choice('algorithm', 'Key type', ['Ed25519', 'RSA 2048', 'RSA 3072', 'RSA 4096'], id === 'rsa-key-generator' ? 'RSA 2048' : 'Ed25519')], async ({ algorithm }, { progress, signal }) => {
    await needCertificates();
    progress('Generating key material…');
    let pair;
    if (algorithm === 'Ed25519') {
      const [secret, publicKey] = await ed25519Pair();
      pair = [pem('PUBLIC KEY', concat(derPrefix.public, publicKey)), pem('PRIVATE KEY', concat(derPrefix.private, secret))];
    } else pair = await rsa(Number(algorithm.split(' ')[1]), signal, progress);
    return { text: pair[0], note: 'The private key is exported without a passphrase.', files: [download('public.pem', pair[0], 'text/plain'), download('private.pem', pair[1], 'text/plain')] };
  }, { secret: true });
}

// Made with OpenSSL for these samples, valid until the end of 2049. Nobody has its key.
const sampleCert = `-----BEGIN CERTIFICATE-----
MIIC/jCCAeagAwIBAgIBATANBgkqhkiG9w0BAQsFADArMRYwFAYDVQQDDA1leGFt
cGxlLmxvY2FsMREwDwYDVQQKDAhMb2NhbEtpdDAeFw0yNjAxMDEwMDAwMDBaFw00
OTEyMzEyMzU5NTlaMCsxFjAUBgNVBAMMDWV4YW1wbGUubG9jYWwxETAPBgNVBAoM
CExvY2FsS2l0MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqq9t6xok
VfppRTOshNQikQBBw5Q3a0cDUhHe2b+HoG/Yoax3A9zVGMf0KeT+hosShXhaQW4I
9nWWQLIhMgbCOJbHPgw1OdnRBeJ6S8+QwCNgAkrIeViAWW+wKQZFFx/97VJgYw20
pQfmeLtElK0Nb+U0TsH7WIvyfXAOpOuWXgRHgI5BosriD+uIT10xEqgLWKXHLPby
b+p0Hfu6Nh1J7ygTq6EpAbrLVww5eDs4Lja8bV6H4gxwYsHHpfVUL5wNibeC/fhc
YoE/uFOf95teiKD+fKta8pxO7y7Pa4z9FP1Z4pL+a8000S7QRqYtZETTgzj0WZsC
wMV/ztL8jcofyQIDAQABoy0wKzAeBgNVHREEFzAVgg1leGFtcGxlLmxvY2FshwTA
qAEUMAkGA1UdEwQCMAAwDQYJKoZIhvcNAQELBQADggEBACHZpqOOQkcGqpW8APTv
RZ2BzfPo4CByEnsIhB2pFtcTiW8IfOhAN2Q6ssD+xE9c/aZ374cbPgGfoMcgvJmq
uCBDI+hpcNNoSnF5zmG4zstUfoaxwDkQu2QfNY1xPg98+HW+a1mc3vgIZl1Kcf0Z
qKLvJsaeAIMFhvo/lXr5jidHSx/WkSbGKkwsS4cQgZfAVB1OzX6E0xcm5zxej/dI
qzR6HxlPjk6QcNMbEo5f+hJErYxt0i6a0FOkpoPPQcvOb9NZa1WVe5c17WccWVfD
/SwikDk++kz0RFk9DynDQgrVFhp2dOISOfHnPUTNZfnqU1GLzzkxwAc9GgyTGUYn
2e0=
-----END CERTIFICATE-----
`;
// The report shows one that has ended and one that ends soon, seen from today: the sample with a name of the same length and other
// dates. Its signature does not fit any more, which the report does not look at.
function sampleBundle() {
  const day = new Date().setUTCHours(0, 0, 0, 0), stamp = days => new Date(day + days * 86400000).toISOString().replace(/\.\d+|[-:T]/g, '').slice(2);
  // The page shows the sample before a run has loaded certificates.js.
  const written = data => `-----BEGIN CERTIFICATE-----\n${toBase64(data).match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  const bytes = String.fromCharCode(...fromBase64(sampleCert.replace(/-----[^-]+-----|\s/g, '')));
  const dated = (name, from, to) => written(Uint8Array.from(bytes.replaceAll('example.local', name).replace('260101000000Z', stamp(from)).replace('491231235959Z', stamp(to)), char => char.charCodeAt(0)));
  return `Samples. The first two have changed dates, so their signatures are not valid.\n${dated('expired.local', -385, -20)}${dated('renewal.local', -350, 15)}${sampleCert}`;
}
const forgeModule = () => import('node-forge').then(module => module.default || module);
// A bundle can hold the private key as well.
const certFields = [asSecret(text('input', 'PEM certificate or bundle', sampleCert)), files('.pem,.crt,.cer,.der', false, 'Open certificate file')];
// The PEM blocks of the chosen file, or of the text box when no file is chosen. A DER file counts as one block.
async function loadBlocks({ input, files: chosen }) {
  await needCertificates();
  const file = chosen?.[0];
  if (!file) return pemBlocks(input);
  const { label, bytes, text: contents } = readCertificateFile(await bytesOf(file), file.name);
  if (!bytes) return pemBlocks(contents);
  return label ? [{ label, pem: pem(label, bytes) }] : [];
}
async function loadCerts(values) {
  await needCertificates();
  const all = await loadBlocks(values), blocks = all.filter(block => /^(?:X509 |TRUSTED )?CERTIFICATE$/.test(block.label)), certs = [];
  for (const block of blocks) {
    try { certs.push(readCertificate(pemBytes(block))); } catch { /* Counted in the note below. */ }
  }
  const file = values.files?.[0], place = file ? ' in ' + file.name : '';
  if (!certs.length) {
    if (blocks.length || !file && /-----BEGIN [\w ]*CERTIFICATE-----/.test(values.input)) throw new Error(`The certificate${place} cannot be read. It may be incomplete: it must run from the BEGIN CERTIFICATE line to the END CERTIFICATE line.`);
    if (all.some(block => block.label === 'PKCS7')) throw new Error(`${file ? file.name : 'This text'} is a PKCS#7 file (.p7b), which cannot be read directly. Convert it to PEM first: openssl pkcs7 ${file && readCertificateFile(await bytesOf(file), file.name).bytes ? '-inform DER ' : ''}-in file.p7b -print_certs -out file.pem`);
    if (all.length) throw new Error(`No certificates were found${place}, only: ${[...new Set(all.map(block => block.label))].join(', ')}.`);
    throw new Error(`No certificates were found${place}. Paste a PEM block or choose a .pem, .crt, .cer or .der file.`);
  }
  const unread = blocks.length - certs.length;
  return { certs, blocks, note: unread ? `${unread} of ${blocks.length} certificates could not be read and ${unread === 1 ? 'is' : 'are'} missing here.` : undefined };
}
const joinNotes = (...notes) => notes.filter(Boolean).join(' ') || undefined;
const isoDay = date => date.toISOString().split('T')[0];
const daysLeft = cert => Math.floor((cert.notAfter - Date.now()) / 86400000);
// PKCS#12 and PKCS#7 files and requests are explained, not read.
tools['cert-inspector'] = tool('Read SSL/TLS certificates and signing requests: subject, issuer, validity, SANs, fingerprints.', [certFields[0], { ...certFields[1], accept: certFields[1].accept + ',.p12,.pfx,.p7b,.p7c,.csr' }], async values => {
  const { certs, blocks, note } = await loadCerts(values);
  const { hashes } = await hashFunctions();
  const [first] = certs, fingerprint = algorithm => asHex(hashes[algorithm](first.der)).match(/../g).join(':').toUpperCase();
  return {
    stats: {
      Certificates: certs.length, Blocks: blocks.length,
      Subject: first.subject || '—',
      Issuer: first.issuer || '—',
      'Not before': isoDay(first.notBefore),
      'Not after': isoDay(first.notAfter),
      'Days left': daysLeft(first),
      'Is CA': first.isCa ? 'Yes' : 'No',
      'Key': first.key,
      'SHA-1 fingerprint': fingerprint('SHA-1'),
      'SHA-256 fingerprint': fingerprint('SHA-256'),
    },
    table: { headers: ['Subject', 'Expires', 'SANs'], rows: certs.map(cert => [cert.subject || '—', isoDay(cert.notAfter), cert.alternativeNames.join(', ') || '—']) },
    note,
  };
});
tools['pem-der-converter'] = tool('Convert PEM blocks to DER bytes, or DER bytes back to PEM.', [choice('mode', 'Direction', ['PEM to DER', 'DER to PEM']), asSecret(text('input', 'PEM text (or DER hex)', sampleCert)), field('label', 'PEM label', 'CERTIFICATE'), files('.pem,.crt,.cer,.der', false, 'Open file')], async ({ mode, input, label, files: chosen }) => {
  await needCertificates();
  const file = chosen?.[0];
  const opened = file ? readCertificateFile(await bytesOf(file), file.name) : { text: input };
  const blocks = opened.bytes ? [] : pemBlocks(opened.text);
  // A file can only be converted to the form it does not have yet, so its contents decide.
  if (blocks.length && (file || mode === 'PEM to DER')) {
    const outputs = blocks.map((block, index) => download(`${block.label.toLowerCase().replaceAll(' ', '-')}${blocks.length > 1 ? '-' + (index + 1) : ''}.der`, pemBytes(block)));
    return { stats: { Blocks: blocks.length }, files: outputs, text: outputs.map(output => output.name).join('\n'), note: mode === 'PEM to DER' ? undefined : `${file.name} is a PEM file, so it was converted to DER.` };
  }
  if (!opened.bytes) {
    if (mode === 'PEM to DER') throw new Error(`No PEM blocks were found in ${file ? file.name : 'the input'}.`);
    if (blocks.length) throw new Error('This text is already PEM. Set the direction to "PEM to DER", or enter the DER bytes as hexadecimal digits.');
    if (file?.size === 0) throw new Error(`${file.name} is empty.`);
  }
  const readDigits = () => {
    try { return fromHex(opened.text); } catch (error) { throw file ? new Error(`${file.name} is a text file without complete PEM blocks or hexadecimal digits.`) : error; }
  };
  // Any other binary file is taken as DER data and gets the label from the form.
  const bytes = opened.bytes || (file && !opened.isText ? await bytesOf(file) : readDigits());
  if (!bytes.length) throw new Error('Enter the DER bytes as hexadecimal digits, or open a file.');
  const typed = (label.trim() || 'CERTIFICATE').toUpperCase(), found = derLabel(bytes);
  if (found === 'PKCS12') throw new Error('These bytes are a PKCS#12 file (.p12 or .pfx), which has no PEM form.');
  const cleanLabel = typed === 'CERTIFICATE' && found ? found : typed;
  const textOut = pem(cleanLabel, bytes);
  return {
    text: textOut, files: [download(cleanLabel.toLowerCase().replaceAll(' ', '-') + '.pem', textOut, 'text/plain')],
    note: joinNotes(mode === 'PEM to DER' && `${file.name} is a DER file, so it was converted to PEM.`, cleanLabel !== typed && `The data is not a certificate, so the label is ${cleanLabel}.`),
  };
}, { secret: true });
tools['cert-chain-sorter'] = tool('Order a certificate bundle from leaf to root and report expiry.', certFields, async values => {
  await needCertificates();
  const { certs, note } = await loadCerts(values);
  const { chain, others, repeats } = sortChain(certs);
  const ordered = [...chain, ...others];
  const rows = ordered.map((cert, index) => [index + 1, cert.subject || '—', cert.issuer || '—', isoDay(cert.notAfter), daysLeft(cert)]);
  const bundle = ordered.map(cert => pem('CERTIFICATE', cert.der)).join('');
  return {
    stats: { Certificates: ordered.length }, table: { headers: ['#', 'Subject', 'Issuer', 'Expires', 'Days left'], rows }, text: bundle, files: [download('chain.pem', bundle, 'text/plain')],
    note: joinNotes(note, repeats && `${repeats === 1 ? '1 repeated certificate was' : `${repeats} repeated certificates were`} left out.`, others.length && `${others.length === 1 ? 'The last certificate does' : `The last ${others.length} certificates do`} not belong to the chain of the first one.`),
  };
});
tools['pem-bundle-splitter'] = tool('Split a PEM bundle into one file per block, delivered as a ZIP.', [asSecret(text('input', 'PEM bundle', sampleCert + '-----BEGIN PRIVATE KEY-----\nbm90LWEtcmVhbC1rZXk=\n-----END PRIVATE KEY-----\n')), files('.pem,.crt,.key,.txt', false, 'Open PEM file')], async values => {
  const blocks = await loadBlocks(values);
  if (!blocks.length) throw new Error(`No PEM blocks were found${values.files?.[0] ? ' in ' + values.files[0].name : ''}.`);
  const { packageFiles } = await import('./files.js');
  const counts = {};
  const items = blocks.map(block => {
    const base = block.label.toLowerCase().replaceAll(' ', '-');
    counts[base] = (counts[base] || 0) + 1;
    return { name: `${base}${blocks.filter(item => item.label === block.label).length > 1 ? '-' + counts[base] : ''}.pem`, blob: new Blob([block.pem], { type: 'text/plain' }) };
  });
  return { stats: { Blocks: blocks.length }, table: { headers: ['Label', 'File'], rows: blocks.map((block, index) => [block.label, items[index].name]) }, files: [await packageFiles(items, 'pem-blocks')] };
}, { secret: true });
tools['cert-expiry-report'] = tool('Report expiry dates for every certificate in a bundle, soonest first.', [Object.assign(freshField('input', certFields[0].label, sampleBundle, 'textarea'), { secret: true }), certFields[1]], async values => {
  const { certs, note } = await loadCerts(values);
  const status = cert => cert.notAfter < Date.now() ? 'Expired' : cert.notBefore > Date.now() ? 'Not yet valid' : daysLeft(cert) <= 30 ? 'Expiring soon' : 'Valid';
  const rows = certs.sort((a, b) => a.notAfter - b.notAfter).map(cert => [cert.subject || '—', isoDay(cert.notAfter), daysLeft(cert), status(cert)]);
  const count = value => rows.filter(row => row[3] === value).length;
  return { stats: { Certificates: rows.length, Expired: count('Expired'), 'Not yet valid': count('Not yet valid'), 'Expiring within 30 days': count('Expiring soon') }, table: { headers: ['Subject', 'Expires', 'Days left', 'Status'], rows }, note };
});

// One alternative name as node-forge expects it: type 2 is a DNS name, type 7 an address.
function readAlternativeName(entry) {
  const wrong = why => new Error(`"${entry}" cannot be an alternative name: ${why}.`);
  const isAddress = /^IP(?: Address)?:/i.test(entry), value = entry.replace(/^(?:IP(?: Address)?|DNS):\s*/i, '');
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(value)) throw wrong('enter only the host name of a web address, without https:// and the path');
  if (/^(?:email|URI|RID|dirName|otherName):/i.test(value)) throw wrong('only host names and IP addresses are supported');
  if (value.includes('/')) throw wrong('enter single names or addresses, without a path or a range');
  if (/^(?:[^:]*|\[.*\]):\d+$/.test(value)) throw wrong('leave out the port');
  if (isAddress || value.includes(':') || /^[\d.]+$/.test(value)) {
    const address = value.replace(/^\[(.*)\]$/, '$1');
    if (!address.includes(':')) return { type: 7, ip: readIPv4(address).text };
    const { text: ip, zone, parts } = readIPv6(address);
    if (zone) throw wrong(`leave out %${zone}, which only has a meaning on one computer`);
    // Go refuses certificates that hold an IPv4 address in the form ::ffff:192.168.1.1.
    const mapped = parts[5] === 0xffff && parts.slice(0, 5).every(part => part === 0);
    return { type: 7, ip: mapped ? parts.slice(6).flatMap(part => [part >> 8, part & 255]).join('.') : ip };
  }
  const wildcard = value.startsWith('*.') ? '*.' : '';
  let name = readHostName(value.slice(wildcard.length)).replace(/\.$/, '');
  // Certificates hold names in other scripts as Punycode (xn--…). URL does the same conversion as a browser's address bar.
  if (/[^\0-\x7f]/.test(name)) try { name = new URL('http://' + name).hostname; } catch { throw wrong('it is not a valid host name'); }
  if (name.length > 253 || name.split('.').some(label => label.length > 63)) throw wrong('it is too long');
  return { type: 2, value: wildcard + name };
}
function parseSanList(value) {
  const found = new Map(value.split(/[\n,]+/).map(entry => entry.trim()).filter(Boolean).map(readAlternativeName).map(name => [(name.ip || name.value).toLowerCase(), name]));
  return [...found.values()];
}
// UTF-8 text allows every character. node-forge's default type is only defined for basic Latin letters.
function certSubject(forge, name, organization, [first]) {
  // A recipe without text input leaves the name empty.
  const commonName = name.trim() || first?.value || first?.ip || '', organizationName = organization.trim();
  if (!commonName && !organizationName) throw new Error('Enter a common name.');
  return Object.entries({ commonName, organizationName }).filter(([, value]) => value).map(([type, value]) => ({ name: type, value, valueTagClass: forge.asn1.Type.UTF8 }));
}
async function certKeys(forge, bits, signal, progress) {
  const [publicPem, privatePem] = await rsa(Number(bits), signal, progress);
  return { publicKey: forge.pki.publicKeyFromPem(publicPem), privateKey: forge.pki.privateKeyFromPem(privatePem) };
}
const certSubjectFields = [
  field('commonName', 'Common name', 'example.local'),
  field('organization', 'Organization (optional)', 'LocalKit Lab'),
  text('sans', 'Subject alternative names, one per line', 'example.local\n192.168.1.20'),
  choice('bits', 'Key size', ['2048', '4096']),
];
tools['csr-generator'] = tool('Create a certificate signing request (CSR) to order an SSL certificate, with a new RSA key.', certSubjectFields, async ({ commonName, organization, sans, bits }, { progress, signal } = {}) => {
  await needReaders();
  const forge = await forgeModule();
  const altNames = parseSanList(sans), subject = certSubject(forge, commonName, organization, altNames);
  progress?.('Generating RSA key pair. Larger keys take longer…');
  const keys = await certKeys(forge, bits, signal, progress);
  const csr = forge.pki.createCertificationRequest();
  csr.publicKey = keys.publicKey;
  csr.setSubject(subject);
  if (altNames.length) csr.setAttributes([{ name: 'extensionRequest', extensions: [{ name: 'subjectAltName', altNames }] }]);
  csr.sign(keys.privateKey, forge.md.sha256.create());
  const csrPem = forge.pki.certificationRequestToPem(csr);
  const keyPem = forge.pki.privateKeyToPem(keys.privateKey);
  return { text: csrPem, files: [download('request.csr.pem', csrPem, 'text/plain'), download('private-key.pem', keyPem, 'text/plain')], note: 'The private key is exported without a passphrase. Keep it secret.' };
}, { secret: true });
tools['self-signed-certificate'] = tool('Issue a self-signed certificate (or a small CA) for LAN testing.', [...certSubjectFields, number('days', 'Validity (days)', 365, { min: 1, max: 3650 }), toggle('isCa', 'CA certificate', false)], async ({ commonName, organization, sans, bits, days, isCa }, { progress, signal } = {}) => {
  await needReaders();
  const forge = await forgeModule();
  const altNames = parseSanList(sans), subject = certSubject(forge, commonName, organization, altNames);
  progress?.('Generating key pair and signing certificate…');
  const keys = await certKeys(forge, bits, signal, progress);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  const serial = random(8);
  serial[0] = serial[0] & 0x7f | 0x40; // The number must be positive.
  cert.serialNumber = asHex(serial);
  cert.validity.notBefore = new Date(Date.now() - 60000);
  cert.validity.notAfter = new Date(Date.now() + Number(days) * 86400000);
  cert.setSubject(subject);
  cert.setIssuer(subject);
  // Without an extKeyUsage list, a CA may sign certificates for every purpose.
  cert.setExtensions([
    { name: 'basicConstraints', cA: Boolean(isCa), critical: true },
    isCa ? { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true } : { name: 'keyUsage', digitalSignature: true, nonRepudiation: true, keyEncipherment: true, critical: true },
    ...(isCa ? [] : [{ name: 'extKeyUsage', serverAuth: true, clientAuth: true }]),
    ...(altNames.length ? [{ name: 'subjectAltName', altNames }] : []),
    { name: 'subjectKeyIdentifier' },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const certPem = forge.pki.certificateToPem(cert);
  const keyPem = forge.pki.privateKeyToPem(keys.privateKey);
  return { text: certPem, files: [download('certificate.pem', certPem, 'text/plain'), download('private-key.pem', keyPem, 'text/plain')], note: isCa ? 'This is a CA certificate. Install it as a trusted root only on your own devices.' : 'Self-signed certificates warn in browsers until you trust them or terminate TLS with a real CA.' + (altNames.length ? '' : ' This one has no alternative names, so browsers reject it even then.'), stats: { 'Not after': cert.validity.notAfter.toISOString().slice(0, 10), 'Is CA': isCa ? 'Yes' : 'No' } };
}, { secret: true });

const sampleMnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
tools['bip39-validator'] = tool('Validate a BIP39 mnemonic phrase and report its entropy size.', [asSecret(text('input', 'Mnemonic phrase', sampleMnemonic))], async ({ input }) => {
  await needRecoveryPhrase();
  const { words, language } = await readRecoveryPhrase(input);
  return { stats: { Words: words.length, ...(language === 'English' ? {} : { 'Word list': language }), 'Entropy bits': (words.length * 11 * 32) / 33, Strength: `${(words.length * 11 * 32) / 33}-bit seed` }, text: 'Valid BIP39 mnemonic.' };
});
tools['bip39-seed'] = tool('Derive the BIP39 seed from a mnemonic and optional passphrase.', [asSecret(text('input', 'Mnemonic phrase', sampleMnemonic)), field('passphrase', 'Passphrase (optional)', '', 'password', { optional: true })], async ({ input, passphrase }) => {
  await needRecoveryPhrase();
  const { phrase } = await readRecoveryPhrase(input);
  const { mnemonicToSeed } = await import('@scure/bip39');
  const seed = await mnemonicToSeed(phrase, passphrase);
  return { stats: { 'Seed bytes': seed.length }, text: asHex(seed), files: [download('seed.hex.txt', asHex(seed) + '\n', 'text/plain')], note: 'The seed is equivalent to the wallet. Keep it offline.' };
}, { secret: true });
tools['mnemonic-backup-sheet'] = tool('Render a printable numbered backup sheet for a mnemonic phrase.', [asSecret(text('input', 'Mnemonic phrase', sampleMnemonic)), field('title', 'Sheet title', 'Recovery phrase backup'), field('footerText', 'Footer text (optional)'), field('watermarkText', 'Watermark text (optional)')], async ({ input, title, footerText, watermarkText }) => {
  await Promise.all([needRecoveryPhrase(), needPdfText()]);
  const { words: found, language } = await readRecoveryPhrase(input);
  const words = found.map(word => word.normalize('NFC')), isDrawn = /^(?:Japanese|Korean|Chinese)/.test(language);
  // The installed fonts have no such letters. The browser draws these words with the fonts of the device.
  const drawn = isDrawn ? await (await import('../shared/drawn-words.js')).drawnWords(words, language) : null;
  if (isDrawn && !drawn) throw new Error(`The phrase is valid, but this device has no letters for some of its words, so the sheet cannot show them. Install a font for ${language}, or make the sheet on another device.`);
  const { PDFDocument, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const heading = (title || '').trim() || 'Recovery phrase backup', footer = (footerText || '').trim(), watermark = (watermarkText || '').trim();
  const order = 'Write the words in order. Store offline. Never photograph or upload this sheet.', warning = 'Anyone with these words controls the wallet.';
  const type = await pdfText(doc, { regular: [isDrawn ? [] : words, footer, order, warning, '0123456789.'], bold: [heading, watermark] });
  const { regular, bold } = type;
  if (watermark) bold.drawCentred(page, watermark, { x: 18, y: 18, width: 559, height: 806, size: 44, angle: 35, color: rgb(0.5, 0.53, 0.5), opacity: 0.07 });
  const top = bold.fit(heading, { width: 499, height: 56, size: 20, min: 8 });
  if (!top) throw new Error('The title is too long for the sheet. Shorten it.');
  for (const [i, line] of top.lines.entries()) bold.draw(page, line, { x: 48, y: 780 + (top.lines.length - 1 - i) * top.leading, size: top.size, color: rgb(0.1, 0.1, 0.1), room: 499 });
  regular.draw(page, order, { x: 48, y: 758, size: 10, color: rgb(0.4, 0.1, 0.1) });
  const pictures = await Promise.all((drawn || []).map(({ png }) => doc.embedPng(png)));
  words.forEach((word, index) => {
    const column = index % 3, row = Math.floor(index / 3);
    const x = 48 + column * 170, y = 720 - row * 34;
    if (isDrawn) {
      const { width, height, above } = drawn[index], number = `${index + 1}.  `, before = regular.width(number), size = Math.min(13, 160 / (before + width));
      regular.draw(page, number, { x, y, size, color: rgb(0, 0, 0) });
      page.drawImage(pictures[index], { x: x + before * size, y: y - (height - above) * size, width: width * size, height: height * size });
      return;
    }
    const entry = `${index + 1}.  ${word}`;
    regular.draw(page, entry, { x, y, size: regular.shrink(entry, 160, 13), color: rgb(0, 0, 0) });
  });
  regular.draw(page, warning, { x: 48, y: 120, size: 10, color: rgb(0.4, 0.1, 0.1) });
  if (footer) {
    const fitted = regular.fit(footer, { width: 499, height: 72, size: 10, min: 6 });
    if (!fitted) throw new Error('The footer text is too long for the sheet. Shorten it.');
    for (const [i, line] of fitted.lines.entries()) regular.draw(page, line, { x: 48, y: 82 - fitted.size - i * fitted.leading, size: fitted.size, color: rgb(0.35, 0.35, 0.35), room: 499 });
  }
  const bytes = await doc.save();
  return { ...(type.note() ? { note: type.note() } : {}), stats: { Words: words.length }, files: [download('mnemonic-backup.pdf', bytes, 'application/pdf')] };
}, { secret: true });

tools['openpgp-tool'] = tool('Encrypt and decrypt PGP messages with a passphrase, or inspect an OpenPGP key.', [choice('mode', 'Operation', ['Encrypt', 'Decrypt', 'Inspect key']), asSecret(text('input', 'Message or armored key', 'Meet at the lab at noon.')), field('passphrase', 'Passphrase', '', 'password'), asSecret(text('key', 'Armored public or private key (inspect mode)', ''))], async ({ mode, input, passphrase, key }) => {
  requireWebCrypto();
  const openpgp = await import('openpgp');
  const broken = what => () => { throw new Error(`This ${what} cannot be read. It may be incomplete: copy it with its BEGIN and END lines and the empty line in between.`); };
  if (mode === 'Inspect key') {
    const armored = key.trim();
    if (!armored.includes('BEGIN PGP')) throw new Error('Paste an armored OpenPGP key.');
    const isPrivate = armored.includes('BEGIN PGP PRIVATE KEY BLOCK');
    const parsed = await (isPrivate ? openpgp.readPrivateKey({ armoredKey: armored }) : openpgp.readKey({ armoredKey: armored })).catch(broken('key'));
    const users = parsed.users.map(user => user.userID?.userID || '—');
    return { stats: { Type: isPrivate ? 'Private key' : 'Public key', Fingerprint: parsed.getFingerprint(), 'Key ID': parsed.getKeyID().toHex(), Users: users.join(', ') || '—' }, text: parsed.getFingerprint() };
  }
  if (!passphrase) throw new Error(mode === 'Encrypt' ? 'Enter a passphrase for symmetric encryption.' : 'Enter the passphrase of the message.');
  if (mode === 'Encrypt') {
    const encrypted = await openpgp.encrypt({ message: await openpgp.createMessage({ text: input }), passwords: [passphrase] });
    return { text: encrypted, files: [download('message.asc', encrypted, 'text/plain')] };
  }
  if (!input.includes('BEGIN PGP MESSAGE')) throw new Error('Paste an armored PGP message to decrypt.');
  const message = await openpgp.readMessage({ armoredMessage: input.trim() }).catch(broken('message'));
  const { data } = await openpgp.decrypt({ message, passwords: [passphrase] }).catch(error => {
    if (/No symmetrically encrypted session key/.test(error.message)) throw new Error('This message was encrypted for a public key, not with a passphrase. Open it with the private key in another program.');
    if (/Modification detected|Session key decryption failed|Authentication tag mismatch/i.test(error.message)) throw new Error('Wrong passphrase, or the message was changed.');
    throw error;
  });
  return { text: String(data) };
}, { secret: true });

const MAX_SCAN = 25 * 1024 ** 2;
tools['secret-scanner'] = tool('Scan text or a ZIP archive for leaked keys, tokens and passwords.', [choice('mode', 'Source', ['Text', 'ZIP archive']), asSecret(text('input', 'Text to scan', 'DATABASE_URL=postgres://app:s3cret@db.local/app\naws_key = AKIAIOSFODNN7EXAMPLE\nregular line\n')), usedWith({ mode: 'ZIP archive' }, files('application/zip,.zip', false, 'ZIP archive to scan'))], async ({ mode, input, files: chosen }, { progress } = {}) => {
  const { findSecrets, findSecretsInBinary } = await import('../shared/secrets.js');
  const headers = ['Type', 'Location', 'Preview', 'Severity'], clean = 'No secrets matched the built-in patterns. This is not a guarantee of cleanliness.';
  const rowsOf = (found, location) => found.map(({ type, preview, severity }) => [type, location, preview, severity]);
  if (mode === 'ZIP archive') {
    const file = requireFile(chosen, 'ZIP archive');
    const [{ Uint8ArrayWriter }, { decodeText }, { openZip }, { isPdf }] = await Promise.all([import('@zip.js/zip.js'), import('../shared/decode.js'), import('../shared/zip.js'), import('../shared/file-routing.js')]);
    const zip = await openZip(file);
    try {
      const findings = [], skipped = [];
      let scanned = 0;
      const skip = (entry, reason) => skipped.push(['Not scanned', entry.filename, reason, '—']);
      const entries = zip.entries.filter(entry => !entry.directory);
      for (const [index, entry] of entries.entries()) {
        progress?.(`Scanning file ${index + 1} of ${entries.length}…`);
        if (entry.encrypted) { skip(entry, 'Protected with a password'); continue; }
        if (/\.(?:zip|gz|tgz|7z|rar|bz2|xz|zst|tar|jar|war|apk|docx|xlsx|pptx|odt|ods|odp|epub)$/i.test(entry.filename)) { skip(entry, 'An archive or Office file inside the ZIP. Extract it and scan it on its own'); continue; }
        if (entry.uncompressedSize > MAX_SCAN) { skip(entry, `Larger than ${MAX_SCAN / 1024 ** 2} MB`); continue; }
        let bytes;
        try { bytes = await entry.getData(new Uint8ArrayWriter()); } catch { skip(entry, 'Damaged or packed in a way that cannot be read'); continue; }
        if (isPdf(bytes, entry.filename)) { skip(entry, 'A PDF, whose text is packed. Read it with PDF to Text and scan the result'); continue; }
        const content = decodeText(bytes).text, start = content.slice(0, 65536);
        // Small packed or encrypted files can be without a zero, but about one of thirteen characters in them is a control character.
        if (start.includes('\0') || (start.match(/[\x02-\x07\x0e-\x1a]/g) || []).length > start.length / 50 + 2) {
          findings.push(...rowsOf(findSecretsInBinary(bytes), entry.filename));
          skipped.push(['Partly scanned', entry.filename, 'Not a text file. Only the readable parts were searched', '—']);
          continue;
        }
        scanned++;
        findings.push(...rowsOf(findSecrets(content), entry.filename));
      }
      const partly = skipped.filter(([state]) => state === 'Partly scanned').length, unread = skipped.length - partly;
      const left = `${skipped.length === 1 ? '1 file was' : `${skipped.length} files were`} not scanned${partly ? ' completely' : ''}`;
      return {
        stats: { 'Files scanned': scanned, Findings: findings.length, ...(partly ? { 'Partly scanned': partly } : {}), ...(unread ? { 'Not scanned': unread } : {}) },
        ...(skipped.length ? { note: `${left} and may contain secrets. The table lists ${skipped.length === 1 ? 'it' : 'them'} with the reason.` } : {}),
        table: findings.length || skipped.length ? { headers, rows: [...findings, ...skipped] } : undefined,
        text: findings.length ? undefined : skipped.length ? `${scanned || partly ? 'No secrets matched the built-in patterns in what was scanned.' : 'No file could be scanned.'} ${left}, so this result does not cover the whole archive.` : clean,
      };
    } finally { await zip.close(); }
  }
  const found = findSecrets(input);
  let redacted = '', cursor = 0;
  for (const { type, start, end } of found) { redacted += `${input.slice(cursor, start)}[REDACTED ${type}]`; cursor = end; }
  redacted += input.slice(cursor);
  return {
    note: found.length ? 'Only values that match the built-in patterns are replaced. Read the text yourself before you share it.' : clean,
    stats: { Findings: found.length }, table: found.length ? { headers, rows: rowsOf(found, 'input') } : undefined, text: redacted, files: found.length ? [download('redacted.txt', redacted, 'text/plain')] : [],
  };
}, { secret: true });
tools['breach-corpus-checker'] = tool('Check whether passwords or their hashes stand in a SHA-256 list of leaked ones that you supply.', [asSecret(text('input', 'Passwords or SHA-256 hashes, one per line', 'password\nhunter2\n5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8')), text('corpus', 'Known-breached SHA-256 hashes, one per line', '5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8')], async ({ input, corpus }) => {
  const { sha256 } = await import('@noble/hashes/sha2.js');
  const known = new Set(lines(corpus).map(line => line.trim().toLowerCase()).filter(line => /^[0-9a-f]{64}$/.test(line)));
  if (!known.size) throw new Error('The corpus contains no SHA-256 hashes. One hash per line is required.');
  const rows = lines(input).map(line => line.trim()).filter(Boolean).map(entry => {
    const hash = /^[0-9a-f]{64}$/i.test(entry) ? entry.toLowerCase() : asHex(sha256(utf8(entry)));
    const shown = entry.length > 24 ? entry.slice(0, 10) + '…' : entry;
    return [shown, hash.slice(0, 16) + '…', known.has(hash) ? 'Found in corpus' : 'Not found'];
  });
  if (!rows.length) throw new Error('Enter at least one password or hash.');
  return { stats: { Checked: rows.length, Found: rows.filter(row => row[2].startsWith('Found')).length }, table: { headers: ['Entry', 'SHA-256', 'Result'], rows }, note: 'No corpus ships with LocalKit. Breach means the exact string appears in the list you supplied.' };
}, { secret: true });

tools['metadata-scrubber'] = tool('Remove author, dates, GPS and other metadata from pictures, PDFs and Office files in one go.', [files('', true, 'Choose files to scrub')], async ({ files: chosen }, { progress, signal } = {}) => {
  if (!chosen?.length) throw new Error('Choose a file to continue.');
  const { isPdf } = await import('../shared/file-routing.js');
  const items = chosen;
  const outputs = [], rows = [];
  for (const [index, file] of items.entries()) {
    const path = file.webkitRelativePath || file.name; // Set when a folder was dropped.
    if (items.length > 1) progress?.(`Cleaning file ${index + 1} of ${items.length}…`);
    try {
      const head = new Uint8Array(await file.slice(0, 2048).arrayBuffer()), start = String.fromCharCode(...head);
      const isPdfFile = isPdf(head, path), isZip = start.startsWith('PK\x03\x04');
      const isImage = start.startsWith('\xff\xd8\xff') || start.startsWith('\x89PNG\r\n\x1a\n') || start.startsWith('RIFF') && start.slice(8, 12) === 'WEBP';
      if (isImage || file.type.startsWith('image/') && !isPdfFile && !isZip && !path.toLowerCase().endsWith('.svg')) {
        const { removeImageMetadata } = await import('../image-metadata.js');
        const { blob, removed, repaired, behind } = await removeImageMetadata(file);
        outputs.push(download(path, blob));
        rows.push([path, [removed ? 'Image metadata stripped' : 'No metadata found', behind && `${behind} ${behind === 1 ? 'byte' : 'bytes'} behind the picture removed, where phones store a video or a second picture`, repaired && 'Cut-off end repaired'].filter(Boolean).join('; '), '']);
        continue;
      }
      let clean = null;
      if (isPdfFile || isZip) {
        const { cleanOffice, cleanPdf } = await import('../shared/document-metadata.js');
        const unlock = async () => (await import('../shared/pdf-open.js')).openFile(file, '', signal);
        clean = await (isPdfFile ? cleanPdf(await bytesOf(file), unlock, { keepDrawing: /\.ait?$/i.test(path) }) : cleanOffice(await bytesOf(file)));
      } else if (start.startsWith('\xd0\xcf\x11\xe0') && /\.(?:doc|xls|ppt)[xm]$/i.test(path)) {
        // The container of the older formats. Office programs also put documents with a password into it.
        const { workbookKind } = await import('../shared/sheets.js');
        throw new Error(workbookKind(await bytesOf(file)) === 'locked' ? 'The file is protected with a password. Remove the password first.' : 'The file is in an older Office format. Open it in your Office program and save a copy in the current format.');
      }
      if (clean) {
        outputs.push(download(path, clean.bytes, file.type || (isPdfFile ? 'application/pdf' : 'application/zip')));
        rows.push([path, clean.removed.length ? 'Removed: ' + clean.removed.join('; ') : 'No metadata found', clean.left.join('; ')]);
      } else {
        outputs.push(download(path, file));
        rows.push([path, 'Passed through (no stripper for this type)', 'Everything']);
      }
    } catch (error) {
      if (isMissingPart(error)) throw error;
      rows.push([path, 'Failed: ' + error.message, '']);
    }
  }
  const left = rows.some(row => row[2]), failed = rows.filter(([, state]) => state.startsWith('Failed')).length;
  return {
    ...(left || failed ? { note: [left && 'Some files still hold things that may tell who made them. See the last column.', failed && `${failed === 1 ? '1 file' : `${failed} files`} could not be cleaned and ${failed === 1 ? 'is' : 'are'} not among the downloads.`].filter(Boolean).join(' ') } : {}),
    stats: { Files: items.length, Scrubbed: rows.filter(([, state]) => !state.startsWith('Failed') && !state.startsWith('Passed')).length }, table: { headers: ['File', 'Result', 'Still in the file'], rows }, files: outputs,
  };
});
tools['gps-map-plot'] = tool('Plot GPS coordinates from photos on a static offline map canvas.', [files('image/*', true, 'Choose photos with EXIF GPS')], async ({ files: chosen }, { progress }) => {
  if (!chosen?.length) throw new Error('Choose a photo to continue.');
  const items = chosen;
  const { readImageMetadata } = await import('../image-metadata.js');
  // EXIF gives signed decimals. XMP gives text such as "48,51.498N" or "48,51,30N".
  const decimal = (value, stated) => {
    if (Number.isFinite(value)) return value;
    const [, whole, minutes, seconds = 0, side] = String(stated ?? '').match(/^\s*(\d+)[,\s]\s*([\d.]+)(?:[,\s]\s*([\d.]+))?\s*([NSEW])\s*$/i) || [];
    return side ? (Number(whole) + minutes / 60 + seconds / 3600) * (/[SW]/i.test(side) ? -1 : 1) : NaN;
  };
  const points = [], unread = [];
  for (const [index, file] of items.entries()) {
    progress?.(`Reading photo ${index + 1} of ${items.length}…`);
    const { metadata, note } = await readImageMetadata(file).catch(error => { if (loadProblem(error)) throw error; return { note: 'could not be read' }; });
    const lat = decimal(metadata?.latitude, metadata?.GPSLatitude), lon = decimal(metadata?.longitude, metadata?.GPSLongitude);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) points.push({ name: file.name, lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)) });
    else if (/(?:could not|cannot) be read/.test(note || '')) unread.push(file.name);
  }
  const canvas = document.createElement('canvas');
  canvas.width = 720; canvas.height = 420;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#101512'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = 'rgba(255,255,255,.14)'; ctx.lineWidth = 1;
  for (let x = 0; x <= canvas.width; x += 90) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke(); }
  for (let y = 0; y <= canvas.height; y += 70) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke(); }
  if (points.length) {
    const lats = points.map(point => point.lat), lons = points.map(point => point.lon);
    const minLat = Math.min(...lats), maxLat = Math.max(...lats), minLon = Math.min(...lons), maxLon = Math.max(...lons);
    const spanLat = (maxLat - minLat) || 0.01, spanLon = (maxLon - minLon) || 0.01;
    ctx.fillStyle = '#d3f578';
    for (const point of points) {
      const x = 30 + (point.lon - minLon) / spanLon * (canvas.width - 60);
      const y = canvas.height - 30 - (point.lat - minLat) / spanLat * (canvas.height - 60);
      ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,.8)';
    ctx.font = '12px sans-serif';
    ctx.fillText(`${minLat.toFixed(4)}, ${minLon.toFixed(4)}`, 30, canvas.height - 8);
    ctx.fillText(`${maxLat.toFixed(4)}, ${maxLon.toFixed(4)}`, canvas.width - 180, 20);
  } else {
    ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.font = '15px sans-serif';
    ctx.fillText(unread.length ? 'No GPS coordinates found in the photos that could be read.' : 'No GPS coordinates found in these photos.', 30, 40);
  }
  const rows = points.map(point => [point.name, point.lat.toFixed(6), point.lon.toFixed(6), `https://www.openstreetmap.org/?mlat=${point.lat}&mlon=${point.lon}#map=15/${point.lat}/${point.lon}`]);
  return {
    notes: [
      points.length && `${points.length === 1 ? 'One photo shows where it was' : `${points.length} photos show where they were`} taken. Remove Metadata deletes the position from JPEG, PNG and WebP files, so that you can share them without it.`,
      unread.length && `The metadata of ${unread.length === 1 ? 'one photo' : `${unread.length} photos`} could not be read, so ${unread.length === 1 ? 'it' : 'they'} may still hold a position: ${unread.slice(0, 5).join(', ')}${unread.length > 5 ? ' …' : ''}`,
    ].filter(Boolean),
    canvas, stats: { Photos: items.length, 'With GPS': points.length, ...(unread.length ? { 'Not readable': unread.length } : {}) }, table: rows.length ? { headers: ['Photo', 'Latitude', 'Longitude', 'Map link (needs network)'], rows } : undefined,
    text: rows.length ? undefined : unread.length ? 'None of the photos that could be read carried GPS coordinates.' : 'None of these photos carried GPS coordinates.',
  };
});
tools['pii-scanner'] = tool('Scan text for personal data (email, phone, card, SSN, IBAN, IP) and optionally redact it.', [text('input', 'Text to scan', 'Contact Ada Lovelace at ada@example.local or +1 312-555-0147.\nPayment card: 4111 1111 1111 1111\nSSN 078-05-1120, server 192.168.1.20'), toggle('redact', 'Redact matches', true), uncertainField], async ({ input, redact, uncertain }) => {
  const [{ findDoubtful, findPersonalData, personalDataTypes }, { findPossible, hiddenNote }] = await Promise.all([import('../shared/personal-data.js'), import('../shared/possible-numbers.js')]);
  let found = findPersonalData(input), rest = '', end = 0;
  // Digits beside a phone number or card may belong to it, those beside an address do not.
  for (const item of found) { rest += input.slice(end, item.start) + (/^(?:Email|IP address)$/.test(item.type) ? '\x01' : '\0').repeat(item.end - item.start); end = item.end; }
  const possible = findPossible(rest + input.slice(end)).map(({ index, text }) => ({ type: 'Uncertain number', value: text, start: index, end: index + text.length }));
  if (uncertain) found = [...found, ...possible].sort((a, b) => a.start - b.start);
  const doubtful = uncertain ? [] : findDoubtful(input, found, possible), shown = doubtful.slice(0, 8).map(value => `“${value}”`);
  const label = { IBAN: '[IBAN]', 'Credit card': '[CARD]', Email: '[EMAIL]', SSN: '[SSN]', Phone: '[PHONE]', 'IP address': '[IP]', 'Uncertain number': '[NUMBER]' };
  const stats = { Matches: found.length };
  for (const type of personalDataTypes) { const n = found.filter(item => item.type === type).length; if (n) stats[type] = n; }
  if (uncertain) stats['Uncertain numbers'] = possible.length;
  let redacted = '', cursor = 0;
  for (const item of found) { redacted += input.slice(cursor, item.start) + label[item.type]; cursor = item.end; }
  redacted += input.slice(cursor);
  return {
    notes: [
      doubtful.length && `Not counted as personal data, but possibly ${doubtful.length === 1 ? 'a phone number or card' : 'phone numbers or cards'}: ${doubtful.length > 8 ? `${shown.join(', ')} and ${doubtful.length - 8} more` : new Intl.ListFormat('en').format(shown)}.`,
      !uncertain && possible.length && `${possible.length === 1 ? 'One number that could be a phone number, card, postcode or ID stays' : `${possible.length.toLocaleString('en')} numbers that could be phone numbers, cards, postcodes or IDs stay`} readable. Switch on “Hide uncertain numbers too” to hide ${possible.length === 1 ? 'it' : 'them'}.`,
      uncertain && (redact || !possible.length ? hiddenNote(possible.length, '[NUMBER]') : `The table lists ${possible.length === 1 ? 'one uncertain number' : `${possible.length.toLocaleString('en')} uncertain numbers`} as well. Switch on “Redact matches” to hide them.`),
      uncertain ? 'Names, street addresses and dates of birth are not recognised, and unusual spellings can be missed. Read the text yourself before you share it.' : 'Names, street addresses, dates of birth and other ID numbers are not recognised, and unusual spellings can be missed. Read the text yourself before you share it.',
    ].filter(Boolean),
    ...(!uncertain && possible.length ? { offer: { values: { uncertain: true, redact: true }, label: possible.length === 1 ? 'Hide the uncertain number too' : `Hide the ${possible.length.toLocaleString('en')} uncertain numbers too` } } : {}),
    stats, table: found.length ? { headers: ['Type', 'Value', 'Index'], rows: found.map(item => [item.type, redact ? label[item.type] : item.value, item.start]) } : undefined, text: redact ? redacted : input,
  };
});
tools['file-vault'] = tool('Pack files into one passphrase-encrypted vault, or open a vault back into a ZIP archive.', [choice('mode', 'Mode', ['Create vault', 'Open vault']), files('', true, 'Files to pack, or the vault file to open'), { ...secretField, label: 'Passphrase' }], async ({ mode, files: chosen, secret }) => {
  if (!secret) throw new Error('Enter the passphrase.');
  if (mode === 'Create vault') {
    const list = Array.isArray(chosen) ? chosen : chosen ? [chosen] : [];
    if (!list.length) throw new Error('Choose at least one file to pack.');
    const archive = await packageFiles(list.map(file => ({ name: file.webkitRelativePath || file.name, blob: file })), 'contents', '', { keepCase: true });
    const locked = await lock(new Uint8Array(await archive.blob.arrayBuffer()), secret);
    return { stats: { Files: list.length }, files: [download('vault.lkitvault', locked, 'application/octet-stream')] };
  }
  const file = requireFile(chosen, 'vault file');
  const unlocked = await unlock(new Uint8Array(await file.arrayBuffer()), secret);
  return { stats: { Bytes: unlocked.length }, files: [download('vault.zip', unlocked, 'application/zip')] };
}, { secret: true });
const gfMul = (a, b) => { let r = 0; while (b) { if (b & 1) r ^= a; const hi = a & 0x80; a = (a << 1) & 0xff; if (hi) a ^= 0x1d; b >>= 1; } return r; };
const gfDiv = (a, b) => {
  if (!b) throw new Error('Share division by zero.');
  if (!a) return 0;
  let r = 1, base = b, exp = 254;
  while (exp) { if (exp & 1) r = gfMul(r, base); base = gfMul(base, base); exp >>= 1; }
  return gfMul(a, r);
};
const gfEval = (coeffs, x) => coeffs.reduce((acc, c) => gfMul(acc, x) ^ c, 0);
// A share is two parts in Base64url with a dot between them. The first is the share number and the data, as version 1.1.0
// wrote it. The second is the threshold, four bytes that all shares of a set have in common, and four check bytes for the
// share. The data are those of the secret and four check bytes of its own, so that a wrong result is noticed.
const checkBytes = async bytes => (await import('@noble/hashes/sha2.js')).sha256(bytes).slice(0, 4);
const sameBytes = (a, b) => a.length === b.length && b.every((byte, i) => byte === a[i]);
async function readShare(line, row) {
  const broken = new Error(`Line ${row} is not a complete share, or a character in it is wrong. Copy it again.`);
  let body, extra;
  try { [body, extra] = line.split('.').map(fromBase64); } catch { throw broken; }
  if (body.length < 2) throw broken;
  if (!extra) return { row, x: body[0], data: body.slice(1) };
  const facts = extra.slice(0, 5);
  if (extra.length !== 9 || line !== `${base64url(body)}.${base64url(extra)}` || !sameBytes(extra.slice(5), await checkBytes(concat(facts, body)))) throw broken;
  return { row, need: facts[0], set: asHex(facts.slice(1)), x: body[0], data: body.slice(1) };
}
tools['shamir-secret-sharing'] = tool('Split a secret into shares, of which a chosen number restore it, or combine shares again.', [choice('mode', 'Mode', ['Split secret', 'Combine shares']), asSecret(text('secret', 'Secret', 'Correct horse battery staple')), number('shares', 'Total shares', 5, { min: 2, max: 255 }), number('threshold', 'Minimum to reconstruct', 3, { min: 2, max: 255 }), asSecret(text('shareInput', 'Shares, one per line (combine mode)', ''))], async ({ mode, secret, shares, threshold, shareInput }) => {
  if (mode === 'Split secret') {
    const total = Math.floor(shares), need = Math.floor(threshold);
    if (need > total) throw new Error('Threshold cannot exceed total shares.');
    const plain = utf8(secret);
    if (!plain.length) throw new Error('Enter a secret.');
    const data = concat(plain, await checkBytes(plain)), set = random(4);
    const polys = [...data].map(byte => [...random(need - 1), byte]);
    const out = [];
    for (let x = 1; x <= total; x++) {
      const body = concat(Uint8Array.of(x), Uint8Array.from(polys.map(coeffs => gfEval(coeffs, x)))), facts = concat(Uint8Array.of(need), set);
      out.push(`${base64url(body)}.${base64url(concat(facts, await checkBytes(concat(facts, body))))}`);
    }
    return { stats: { Shares: total, Threshold: need }, text: out.join('\n') };
  }
  const parsed = [];
  for (const [i, line] of lines(shareInput).entries()) {
    if (!line.trim()) continue;
    const share = await readShare(line.trim(), i + 1), twin = parsed.find(other => other.x === share.x && other.set === share.set);
    if (!twin) parsed.push(share);
    else if (!sameBytes(twin.data, share.data)) throw new Error(`Lines ${twin.row} and ${share.row} have the same share number but different contents. They belong to different secrets, or one of them is mistyped.`);
  }
  if (!parsed.length) throw new Error('Paste at least two shares.');
  const [first] = parsed, { need, set } = first;
  const stranger = parsed.find(share => share.set !== set || share.need !== need || share.data.length !== first.data.length);
  if (stranger) throw new Error(`The shares do not belong together: line ${stranger.row} is from another secret than line ${first.row}.`);
  if (parsed.length < (need || 2)) throw new Error(need ? `This secret needs ${need} different shares. You entered ${parsed.length}.` : 'Paste at least two different shares.');
  const xs = parsed.map(share => share.x);
  const terms = xs.map((x, i) => xs.reduce((term, other, k) => k === i ? term : gfMul(term, gfDiv(other, x ^ other)), 1));
  const out = first.data.map((_, j) => parsed.reduce((value, share, i) => value ^ gfMul(share.data[j], terms[i]), 0));
  const wrong = 'These shares do not give the secret.';
  if (need) {
    const plain = out.slice(0, -4);
    if (!sameBytes(out.slice(-4), await checkBytes(plain))) throw new Error(`${wrong} At least one of them was changed.`);
    return { stats: { Shares: parsed.length, Bytes: plain.length }, text: decoder.decode(plain) };
  }
  let plain;
  try { plain = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(out); } catch { throw new Error(`${wrong} There are too few of them, they belong to different secrets, or one is mistyped.`); }
  return {
    stats: { Shares: parsed.length, Bytes: out.length }, text: plain,
    note: 'These shares were made by LocalKit 1.1.0 or older. They do not say how many are needed, so LocalKit cannot tell whether this is the right secret. Too few shares or a mistyped character give a wrong text. To get shares that are checked, split the secret again.',
  };
}, { secret: true });
tools['bip39-generator'] = tool('Generate a new BIP39 recovery phrase (seed phrase) of 12 to 24 words for a crypto wallet.', [
  choice('words', 'Phrase length (words)', ['12', '15', '18', '21', '24']),
], async ({ words }) => {
  const [{ generateMnemonic }, { wordlist }] = await Promise.all([
    import('@scure/bip39'),
    import('@scure/bip39/wordlists/english.js'),
  ]);
  const bits = Number(words) * 11 * 32 / 33;
  const phrase = generateMnemonic(wordlist, bits);
  return {
    text: phrase,
    stats: { Words: Number(words), 'Entropy bits': bits },
    files: [download('mnemonic.txt', phrase + '\n', 'text/plain')],
  };
}, { secret: true });
tools['token-generator'] = tool('Generate bulk random machine tokens (hex, alphanumeric, or base64url).', [
  number('count', 'How many tokens', 10, { min: 1, max: 500 }), number('length', 'Characters each', 32, { min: 1, max: 512 }),
  choice('charset', 'Charset', ['Hexadecimal', 'Alphanumeric', 'Base64url']),
], ({ count, length, charset }) => {
  const out = [];
  for (let i = 0; i < count; i++) {
    if (charset === 'Hexadecimal') out.push(asHex(random(Math.ceil(length / 2))).slice(0, length));
    else if (charset === 'Base64url') out.push(base64url(random(Math.ceil(length * 3 / 4))).slice(0, length));
    else out.push(gen(alphabetSets.lower + alphabetSets.upper + alphabetSets.digits, length));
  }
  return { text: out.join('\n'), stats: { Tokens: count, 'Characters each': length } };
}, { secret: true });
tools['password-strength'] = tool('Check how strong a password is: entropy, time to crack and weak parts. It stays in this browser.', [
  field('password', 'Password to analyse', '', 'password'),
], async ({ password }) => {
  const value = String(password || '');
  if (!value) throw new Error('Enter a password to analyse.');
  const { guessPassword } = await import('../shared/password-guesses.js');
  const { bits: entropy, pool, parts, shortened } = await guessPassword(value);
  const issues = [], textsOf = (...kinds) => [...new Set(parts.filter(part => kinds.includes(part.kind)).map(part => part.text))];
  const common = textsOf('common'), words = textsOf('word'), swapped = textsOf('swapped'), names = textsOf('letters'), repeats = textsOf('repeat');
  if (parts.length === 1 && common.length) issues.push('This is one of the most common passwords in the world.');
  else if (common.length) issues.push('Contains one of the most common passwords.');
  if (words.length) issues.push(`Contains dictionary word(s): ${words.map(word => word.toLowerCase()).join(', ')}.`);
  if (textsOf('phrase').length) issues.push('Contains a phrase like those that LocalKit 1.1.0 made. It had only 24 words for them.');
  if (names.length) issues.push('Contains a part that reads like a word or name.');
  if (swapped.length) issues.push('Contains a word with swapped characters. These are tried early.');
  if (repeats.some(item => new Set(item.toLowerCase()).size === 1)) issues.push('Long runs of the same character are easy to guess.');
  if (repeats.some(item => new Set(item.toLowerCase()).size > 1)) issues.push('Repeats an earlier part.');
  if (textsOf('sequence').length) issues.push('Contains a simple character sequence.');
  if (textsOf('keys').length) issues.push('Contains a keyboard walk.');
  if (textsOf('year').length) issues.push('Contains a year — dates are guessed early.');
  if (textsOf('date').length) issues.push('Contains a date — dates are guessed early.');
  if (shortened) issues.push('Only the first 256 characters were analysed.');
  if (value.length < 12) issues.push('Under 12 characters — length is the strongest lever.');
  if (!/[^\p{L}\p{M}\p{N}]/u.test(value)) issues.push('No symbols; adding some enlarges the alphabet.');
  const guesses = Math.pow(2, Math.max(0, entropy - 1));
  const fmtDuration = seconds => {
    if (!Number.isFinite(seconds)) return 'forever';
    if (seconds < 1) return 'instantly';
    const units = [['year', 31557600], ['month', 2629800], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]];
    for (const [name, size] of units) if (seconds >= size) { const n = Math.floor(seconds / size); return `about ${n} ${name}${n === 1 ? '' : 's'}`; }
    return 'instantly';
  };
  const verdict = entropy < 28 ? 'Very weak' : entropy < 45 ? 'Weak' : entropy < 65 ? 'Fair' : entropy < 90 ? 'Strong' : 'Excellent';
  const text = [
    `Verdict: ${verdict} (${Math.round(entropy)} bits of estimated entropy)`,
    '',
    `Average crack time — online throttled (100 guesses/hour): ${fmtDuration(guesses / (100 / 3600))}`,
    `Average crack time — offline farm (10 billion guesses/second): ${fmtDuration(guesses / 1e10)}`,
    '',
    ...(issues.length ? ['Issues:', ...issues.map(x => `- ${x}`)] : ['No obvious weak patterns found.']),
  ].join('\n');
  return { text, stats: { Verdict: verdict, 'Entropy bits': Math.round(entropy), Length: value.length, 'Character pool': pool } };
}, { secret: true });
const cipherDir = choice('mode', 'Mode', ['Encode', 'Decode']);
const shiftLetters = (input, shiftFor) => [...String(input)].map(ch => {
  if (!/[A-Za-z]/.test(ch)) return ch;
  const base = ch <= 'Z' ? 65 : 97;
  const shift = ((shiftFor(ch) % 26) + 26) % 26;
  return String.fromCharCode(base + (ch.charCodeAt(0) - base + shift) % 26);
}).join('');
tools['caesar-cipher'] = tool('Caesar cipher with any shift. Decode tries the shift backwards; the Brute force list shows every shift.', [
  text('input', 'Text', 'Hello, World!'), cipherDir, number('shift', 'Shift', 13, { min: 0, max: 25 }),
  toggle('brute', 'List all 25 shifts instead', false),
], ({ input, mode, shift, brute }) => {
  if (brute) {
    const lines = Array.from({ length: 25 }, (_, i) => `${String(i + 1).padStart(2)}: ${shiftLetters(input, () => i + 1)}`);
    return { text: lines.join('\n'), stats: { Shifts: 25 } };
  }
  const amount = (mode === 'Encode' ? shift : 26 - shift) % 26;
  const out = shiftLetters(input, () => amount);
  return { text: out, stats: { Mode: mode, Shift: shift } };
});
tools['atbash-cipher'] = tool('Atbash substitution: A↔Z, B↔Y, and so on. The cipher is its own inverse.', [
  text('input', 'Text', 'Hello, World!'),
], ({ input }) => {
  const out = shiftLetters(input, ch => {
    const base = ch <= 'Z' ? 65 : 97;
    return 25 - (ch.charCodeAt(0) - base) * 2;
  });
  return { text: out, stats: { Characters: [...input].filter(c => /[A-Za-z]/.test(c)).length } };
});
const keyedShift = (key, direction) => {
  const keyLetters = String(key || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (!keyLetters) throw new Error('The key needs at least one letter.');
  let index = 0;
  return ch => {
    if (!/[A-Za-z]/.test(ch)) return 0;
    const k = keyLetters[index++ % keyLetters.length].charCodeAt(0) - 65;
    return direction * k;
  };
};
tools['vigenere-cipher'] = tool('Vigenère cipher. The key repeats and non-letters do not advance it.', [
  asSecret(text('input', 'Text', 'Meet me at the park')), cipherDir, asSecret(field('key', 'Key', 'KEY')),
], ({ input, mode, key }) => {
  const out = shiftLetters(input, keyedShift(key, mode === 'Encode' ? 1 : -1));
  return { text: out, stats: { Mode: mode, 'Key length': String(key).replace(/[^A-Za-z]/g, '').length } };
}, { secret: true });
tools['beaufort-cipher'] = tool('Beaufort cipher (C = K − P). Encoding and decoding are the same operation.', [
  asSecret(text('input', 'Text', 'Meet me at the park')), asSecret(field('key', 'Key', 'KEY')),
], ({ input, key }) => {
  const keyLetters = String(key || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (!keyLetters) throw new Error('The key needs at least one letter.');
  let index = 0;
  const out = [...String(input)].map(ch => {
    if (!/[A-Za-z]/.test(ch)) return ch;
    const base = ch <= 'Z' ? 65 : 97;
    const p = ch.toUpperCase().charCodeAt(0) - 65;
    const k = keyLetters[index++ % keyLetters.length].charCodeAt(0) - 65;
    return String.fromCharCode(base + ((k - p) % 26 + 26) % 26);
  }).join('');
  return { text: out, stats: { 'Key length': keyLetters.length } };
}, { secret: true });
const modInverse = (a, m) => { let [oldR, r] = [a, m]; let [oldS, s] = [1, 0]; while (r) { const q = Math.floor(oldR / r); [oldR, r] = [r, oldR - q * r]; [oldS, s] = [s, oldS - q * s]; } return (oldS % m + m) % m; };
tools['affine-cipher'] = tool('Affine cipher: E(x) = (a·x + b) mod 26. “a” must be coprime to 26 (1, 3, 5, 7, 9, 11, 15, 17, 19, 21, 23, or 25).', [
  text('input', 'Text', 'Hello, World!'), cipherDir, number('a', 'a', 5, { min: 1, max: 25 }), number('b', 'b', 8, { min: 0, max: 25 }),
], ({ input, mode, a, b }) => {
  if ([2, 13].includes(a % 26) || a % 2 === 0) throw new Error('“a” must be coprime to 26 so the cipher can be inverted.');
  const out = [...String(input)].map(ch => {
    if (!/[A-Za-z]/.test(ch)) return ch;
    const base = ch <= 'Z' ? 65 : 97;
    const x = ch.charCodeAt(0) - base;
    const y = mode === 'Encode' ? (a * x + b) % 26 : (modInverse(a, 26) * (x - b) % 26 + 26) % 26;
    return String.fromCharCode(base + y);
  }).join('');
  return { text: out, stats: { Mode: mode, a, b } };
});
const playfairGrid = key => {
  const seen = new Set();
  const letters = [];
  for (const ch of (String(key || '').toUpperCase().replace(/J/g, 'I').replace(/[^A-Z]/g, '') + 'ABCDEFGHIKLMNOPQRSTUVWXYZ')) {
    if (!seen.has(ch)) { seen.add(ch); letters.push(ch); }
  }
  return letters;
};
tools['playfair-cipher'] = tool('Playfair cipher on a 5×5 grid (J merges into I). Padding X between doubled letters stays visible when decrypting.', [
  asSecret(text('input', 'Text', 'Hide the gold')), cipherDir, asSecret(field('key', 'Keyword', 'PLAYFAIR')),
], ({ input, mode, key }) => {
  const grid = playfairGrid(key);
  const pos = Object.fromEntries(grid.map((ch, i) => [ch, [Math.floor(i / 5), i % 5]]));
  const clean = s => String(s).toUpperCase().replace(/J/g, 'I').replace(/[^A-Z]/g, '');
  const pairs = [];
  if (mode === 'Encode') {
    const letters = clean(input);
    for (let i = 0; i < letters.length; i++) {
      let a = letters[i];
      let b = letters[i + 1] || 'X';
      if (a === b) b = 'X';
      else i++;
      pairs.push([a, b]);
    }
    if (!pairs.length) throw new Error('The text needs at least one letter.');
  } else {
    const letters = clean(input);
    if (letters.length % 2) throw new Error('Ciphertext must have an even number of letters.');
    for (let i = 0; i < letters.length; i += 2) pairs.push([letters[i], letters[i + 1]]);
  }
  const out = pairs.map(([a, b]) => {
    const [ra, ca] = pos[a];
    const [rb, cb] = pos[b];
    let na; let nb;
    if (ra === rb) { const d = mode === 'Encode' ? 1 : -1; na = [ra, (ca + d + 5) % 5]; nb = [rb, (cb + d + 5) % 5]; }
    else if (ca === cb) { const d = mode === 'Encode' ? 1 : -1; na = [(ra + d + 5) % 5, ca]; nb = [(rb + d + 5) % 5, cb]; }
    else { na = [ra, cb]; nb = [rb, ca]; }
    return grid[na[0] * 5 + na[1]] + grid[nb[0] * 5 + nb[1]];
  }).join('');
  return { text: out, stats: { Mode: mode, Pairs: pairs.length } };
}, { secret: true });
tools['a1z26-codec'] = tool('Convert between letters and A1Z26 numbers (A=1 … Z=26).', [
  text('input', 'Text or numbers', 'Hello World'), choice('mode', 'Direction', ['Letters to Numbers', 'Numbers to Letters']),
], ({ input, mode }) => {
  const source = String(input);
  if (mode === 'Letters to Numbers') {
    // A hyphen in the text is doubled next to a letter, because single ones join the numbers of a word. A slash is
    // always doubled, because a single one stands between words.
    let out = source.replace(/(?<=[A-Za-z])-|-(?=[A-Za-z])/g, '--').replaceAll('/', '//').replace(/[A-Za-z]+/g, word => Array.from(word, ch => ch.toUpperCase().charCodeAt(0) - 64).join('-'));
    // Words of one letter: numbers with only a space or a comma between them would be read as one word.
    if (!/\d-+\d/.test(out)) out = out.replace(/(?<=\d),+(?=\d)/g, commas => commas + commas).replace(/(?<=\S)\s+(?=\S)/g, space => ' /' + space);
    return {
      text: out, stats: { Characters: source.length },
      ...(/\d/.test(source) ? { note: 'The text contains digits. They look the same as the numbers of letters, so this result cannot be converted back exactly.' } : {}),
    };
  }
  let letters = 0;
  const letter = token => {
    const n = Number(token);
    if (!Number.isInteger(n) || n < 1 || n > 26) throw new Error(`“${token}” is not a number from 1 to 26.`);
    letters++;
    return String.fromCharCode(64 + n);
  };
  const foreign = source.split(/[\s,/-]+/).find(token => /[A-Za-z]/.test(token));
  if (foreign) letter(foreign);
  // Hyphens join the letters of a word, so spaces stand between words. Otherwise spaces and commas stand between letters
  // and a slash between words. Doubled hyphens, slashes and commas stand for the sign itself. All other signs stay.
  const isJoined = /\d-+\d/.test(source);
  const word = isJoined ? '\\d+(?:-\\d+)*' : '\\d+(?:(?!(?:,,)+\\d)[\\s,]+\\d+)*(?:,(?!,))?';
  const parts = new RegExp(`(${word})|(?<=\\d)--|--(?=\\d)|//|(?<![ \\t])[ \\t]*/(?!/)(\\s*)|(?<=\\d)((?:,,)+)(?=\\d)`, 'g');
  const out = source.replace(parts, (sign, numbers, space, commas) => {
    if (numbers) return numbers.split(/[\s,-]+/).filter(Boolean).map(letter).join('') + (/^\d+,$/.test(numbers) ? ',' : '');
    if (space !== undefined) return space || ' ';
    return commas && !isJoined ? commas.slice(commas.length / 2) : commas || sign[0];
  });
  return { text: out, stats: { Letters: letters } };
});
const rc4Bytes = (data, key) => {
  const s = Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; [s[i], s[j]] = [s[j], s[i]]; }
  let i = 0; j = 0;
  return data.map(byte => { i = (i + 1) & 255; j = (j + s[i]) & 255; [s[i], s[j]] = [s[j], s[i]]; return byte ^ s[(s[i] + s[j]) & 255]; });
};
const keyBytes = (key, hexKey) => {
  const value = String(key || '');
  if (hexKey) { const bytes = fromHex(value); if (!bytes.length) throw new Error('Enter the key as hexadecimal.'); return bytes; }
  const bytes = utf8(value);
  if (!bytes.length) throw new Error('Enter a key.');
  return bytes;
};
tools['rc4-cipher'] = tool('RC4 stream cipher. Encrypt outputs hex; decrypt takes hex. Never reuse a keystream.', [
  asSecret(text('input', 'Text (or hex when decrypting)', 'Attack at dawn')), choice('mode', 'Mode', ['Encrypt', 'Decrypt']),
  asSecret(field('key', 'Key', 'secret')), toggle('hexKey', 'Key above is hex', false),
], ({ input, mode, key, hexKey }) => {
  const keyB = keyBytes(key, hexKey);
  if (mode === 'Encrypt') {
    const out = rc4Bytes(utf8(String(input)), keyB);
    return { text: asHex(out), stats: { Mode: mode, 'Ciphertext bytes': out.length } };
  }
  const raw = fromHex(String(input));
  const out = rc4Bytes(raw, keyB);
  return { text: decoder.decode(out), stats: { Mode: mode, 'Plaintext bytes': out.length } };
}, { secret: true });
tools['xor-cipher'] = tool('Repeating-key XOR. Encrypt outputs hex; decrypt takes hex.', [
  asSecret(text('input', 'Text (or hex when decrypting)', 'Hello, XOR!')), choice('mode', 'Mode', ['Encrypt', 'Decrypt']),
  asSecret(field('key', 'Key', 'key')), toggle('hexKey', 'Key above is hex', false),
], ({ input, mode, key, hexKey }) => {
  const keyB = keyBytes(key, hexKey);
  const data = mode === 'Encrypt' ? utf8(String(input)) : fromHex(String(input));
  const out = data.map((byte, i) => byte ^ keyB[i % keyB.length]);
  return {
    text: mode === 'Encrypt' ? asHex(out) : decoder.decode(out),
    stats: { Mode: mode, Bytes: out.length, 'Key bytes': keyB.length },
  };
}, { secret: true });
const murmur3 = (bytes, seed) => {
  let h = seed >>> 0;
  const c1 = 0xcc9e2d51;
  const c2 = 0x1b873593;
  const rotl = (x, r) => ((x << r) | (x >>> (32 - r))) >>> 0;
  for (let i = 0; i + 4 <= bytes.length; i += 4) {
    let k = (bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)) >>> 0;
    k = Math.imul(k, c1);
    k = rotl(k, 15);
    k = Math.imul(k, c2);
    h ^= k;
    h = rotl(h, 13);
    h = (Math.imul(h, 5) + 0xe6546b64) >>> 0;
  }
  let k = 0;
  const tail = bytes.length & 3;
  for (let i = bytes.length - tail; i < bytes.length; i++) k ^= bytes[i] << ((i & 3) * 8);
  if (tail) { k = Math.imul(k, c1); k = rotl(k, 15); k = Math.imul(k, c2); h ^= k; }
  h ^= bytes.length;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0).toString(16).padStart(8, '0');
};
tools['legacy-hashes'] = tool('Non-cryptographic checksums: FNV-1 / FNV-1a (32 and 64-bit), DJB2, Jenkins one-at-a-time, and MurmurHash3.', [
  text('input', 'Text to hash', 'LocalKit'), choice('algorithm', 'Algorithm', ['FNV-1a 32-bit', 'FNV-1 32-bit', 'FNV-1a 64-bit', 'FNV-1 64-bit', 'DJB2', 'DJB2 XOR', 'Jenkins one-at-a-time', 'MurmurHash3 x86 32-bit']),
  number('seed', 'MurmurHash3 seed', 0, { min: 0 }),
], ({ input, algorithm, seed }) => {
  const bytes = utf8(String(input));
  let digest;
  if (algorithm.endsWith('64-bit')) {
    let h = 14695981039346656037n;
    const multiply = () => { h = (h * 1099511628211n) & 0xffffffffffffffffn; };
    for (const byte of bytes) {
      if (algorithm.includes('1a')) { h ^= BigInt(byte); multiply(); }
      else { multiply(); h ^= BigInt(byte); }
    }
    digest = h.toString(16).padStart(16, '0');
  } else if (algorithm.startsWith('FNV-1')) {
    let h = 2166136261;
    for (const byte of bytes) {
      if (algorithm.includes('1a')) { h ^= byte; h = Math.imul(h, 16777619); }
      else { h = Math.imul(h, 16777619); h ^= byte; }
    }
    digest = (h >>> 0).toString(16).padStart(8, '0');
  } else if (algorithm.startsWith('DJB2')) {
    let h = 5381;
    for (const byte of bytes) h = ((h * 33) + byte) >>> 0;
    if (algorithm === 'DJB2 XOR') { h = 5381; for (const byte of bytes) h = ((h * 33) ^ byte) >>> 0; }
    digest = (h >>> 0).toString(16).padStart(8, '0');
  } else if (algorithm === 'Jenkins one-at-a-time') {
    let h = 0;
    for (const byte of bytes) { h = (h + byte) >>> 0; h = (h + (h << 10)) >>> 0; h ^= h >>> 6; }
    h = (h + (h << 3)) >>> 0;
    h ^= h >>> 11;
    h = (h + (h << 15)) >>> 0;
    digest = (h >>> 0).toString(16).padStart(8, '0');
  } else {
    digest = murmur3(bytes, seed >>> 0);
  }
  return { text: digest, stats: { Algorithm: algorithm, 'Input bytes': bytes.length, Digest: digest } };
});
const parseAesKey = value => {
  const raw = String(value || '').trim();
  if (!raw) throw new Error('Enter a key: 16, 24, or 32 bytes as hex or base64.');
  // Digits alone are hex when they have the length of a key, otherwise they can be base64. Hex digits with anything between them that
  // fromHex() passes over (00 11, 00-11, 0x00, 0x11) are never base64, also when a digit is missing: base64 would be another key.
  const digitsOnly = /^[\da-f]+$/i.test(raw), isHex = digitsOnly ? [32, 48, 64].includes(raw.length) : /^(?:0x|\\x|[\da-f\s:,;|'"()[\]{}-])+$/i.test(raw);
  let bytes;
  if (isHex) try { bytes = fromHex(raw); } catch { throw new Error('The key is not complete hexadecimal text. Write two digits for each byte.'); }
  else bytes = readBase64(raw, 'The key is neither valid hex nor valid base64.');
  if (![16, 24, 32].includes(bytes.length)) throw new Error(`Key is ${bytes.length} ${bytes.length === 1 ? 'byte' : 'bytes'}; AES needs 16, 24, or 32 bytes (32, 48, or 64 hex characters).`);
  return bytes;
};
// The IV behind "IV (hex):", or on the next line with letters or digits, as { values, below }, or null when it is cut. `least` is the
// number of digits of a complete one. What stands behind a complete one does not matter: "00 11 … ff, keep". `values` holds more than one
// for GCM, where an IV can be longer than usual or run into a word such as "added".
function statedIv(text, least) {
  const other = /[\p{L}\d]/u, lines = text.split(/\r\n?|\n/), below = Math.max(0, lines.findIndex(line => other.test(line))), line = lines[below].replace(/^[^\p{L}\d]+/u, '');
  let hex = /^(?:0x)?([\da-f]{24,})/i.exec(line)?.[1], behind = '';
  if (!hex) {
    const found = /^(?:(?:0x)?[\da-f]+(?:(?=_|Key bits:)|(?![\p{L}\d]))[\s:-]*)*/iu.exec(line)[0], [first = '', ...more] = found.replace(/0x/gi, '').split(/[\s:-]+/).filter(Boolean);
    // A longer group behind the pairs of an IV is a word or another number.
    const end = more.findIndex(group => group.length > first.length);
    hex = first + more.slice(0, end < 0 ? undefined : end).join('');
    behind = line.slice(found.length);
  }
  if (hex.length >= least) return { below, values: [...new Set(least === 32 ? [32] : [hex.length - hex.length % 2, 32, 24])].filter(size => size <= hex.length).map(size => fromHex(hex.slice(0, size))), isOdd: hex.length % 2 > 0 };
  return !hex || least === 32 || hex.length % 2 || /^\s*(?:…|\.\.)/.test(behind) || below && other.test(behind) ? null : { below, values: [fromHex(hex)] };
}
tools['aes-cipher'] = tool('AES encryption in CBC, GCM and CTR mode, plus AES key wrap. Keys are hex or base64 (16, 24, or 32 bytes).', [
  asSecret(text('input', 'Text (or base64 ciphertext / hex key when wrapping)', 'Meet me at the park')),
  choice('mode', 'Mode', ['Encrypt CBC', 'Decrypt CBC', 'Encrypt GCM', 'Decrypt GCM', 'Encrypt CTR', 'Decrypt CTR', 'Wrap key', 'Unwrap key']),
  asSecret(field('key', 'Key (hex or base64)')),
  field('iv', 'IV / nonce (hex; blank on encrypt generates one)', ''),
], async ({ input, mode, key, iv }) => {
  const keyBytes = parseAesKey(key);
  if (mode.endsWith('key')) {
    const source = fromHex(String(input));
    const output = await (mode === 'Wrap key' ? aesWrapKey : aesUnwrapKey)(keyBytes, source);
    return { text: asHex(output), stats: { Mode: mode, [mode === 'Wrap key' ? 'Wrapped bytes' : 'Key bytes']: output.length } };
  }
  const [action, cipherMode] = mode.split(' ');
  const algorithmName = 'AES-' + cipherMode;
  const gcm = algorithmName === 'AES-GCM';
  let ivBytes = null;
  if (iv && String(iv).trim()) try { ivBytes = fromHex(String(iv)); } catch { throw new Error('The IV is not complete hexadecimal text.'); }
  const payload = String(input);
  if (action === 'Encrypt') {
    if (!ivBytes) ivBytes = random(gcm ? 12 : 16);
    const cipher = await aesEncrypt(algorithmName, keyBytes, ivBytes, payload);
    const textOut = `Mode: ${algorithmName} encrypt\nIV (hex): ${asHex(ivBytes)}\nKey bits: ${keyBytes.length * 8}\n\n${toBase64(cipher)}`;
    return { text: textOut, stats: { Mode: mode, 'Key bits': keyBytes.length * 8, 'IV (hex)': asHex(ivBytes) } };
  }
  // The text of an earlier run names its IV. Only for decrypting: the same key and IV must not be used for a second text.
  const label = 'IV (hex):', labelAt = payload.indexOf(label), ivCut = 'The IV in the text is not complete. Copy the line that begins with “IV (hex):” to its end, or enter the IV in its field.';
  const stated = labelAt >= 0 ? statedIv(payload.slice(labelAt + label.length), gcm ? 24 : 32) : null;
  if (!ivBytes && labelAt >= 0 && !stated) throw new Error(ivCut);
  if (!ivBytes && !stated) throw new Error('Enter the IV (hex), or paste the full encrypt output which includes it.');
  let rest = payload;
  if (stated?.below) {
    // The IV stands on a line of its own, which is not the encrypted text.
    const lines = payload.slice(labelAt).split(/\r\n?|\n/);
    lines.splice(0, stated.below + 1);
    rest = payload.slice(0, labelAt) + '\n' + lines.join('\n');
  }
  const lastPart = rest.replace(/^[ \t]*(?:Mode|IV \(hex\)|Key bits):.*$/gm, '').trim().split(/\n\s*\n/).pop().replace(/\s+/g, '');
  // When all line ends of an earlier output are lost, the encrypted text stands behind the number of key bits.
  const body = lastPart || new RegExp(`Key bits:\\s*(?:${keyBytes.length * 8}|\\d+\\s)([A-Za-z\\d+/=_\\s-]+)$`).exec(payload)?.[1].replace(/\s+/g, '');
  if (!body) throw new Error(stated?.below && !rest.includes('Key bits:') ? ivCut : 'No encrypted text was found. Paste the whole output of the encryption, or its last line.');
  const cipher = readBase64(body, 'The ciphertext is not valid base64.');
  // An IV for GCM can have any length, so a short one is tried before it is called cut. Nearly all have 12 bytes.
  const tries = ivBytes ? [ivBytes] : stated.values;
  let plain;
  for (const [index, value] of tries.entries()) try {
    plain = await aesDecrypt(algorithmName, keyBytes, value, cipher);
    break;
  } catch (error) {
    if (!loadProblem(error) && index < tries.length - 1) continue;
    if (!ivBytes && (value.length < 12 || stated.isOdd) && !loadProblem(error)) error.message += ' ' + ivCut.replace('is not', 'may not be');
    throw error;
  }
  const output = decoder.decode(plain);
  // Only GCM notices a wrong key every time. With CBC, one wrong key in 256 gives something that looks complete.
  const unreadable = /[\ufffd\0-\x08\x0e-\x1f]/.test(output);
  return {
    ...(gcm ? {} : { note: `${unreadable ? 'This is not readable text, so the key or IV is probably wrong. ' : ''}${algorithmName} cannot tell whether the key and IV are right. AES-GCM can.` }),
    text: output, stats: { Mode: mode, 'Key bits': keyBytes.length * 8, 'Plaintext bytes': plain.length },
  };
}, { secret: true });
