import { text, field, number, files, choice, toggle, tool, asHex, fromBase64, toBase64, base64url, bytesOf, requireFile, download, decoder, utf8, pretty, randomInt } from './schema.js';

export const tools = {};
const tokenField = text('token', 'JWT');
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
  const output = Array.from({ length: count }, () => {
    let value;
    do { value = gen(alphabet, length); } while (!enabled.every(set => [...value].some(char => set.includes(char))));
    return value;
  });
  return { stats: { Characters: length, 'Alphabet size': alphabet.length }, text: output.join('\n') };
}, { action: 'Generate passwords' });
tools['passphrase-generator'] = tool('Generate a passphrase from randomly selected words.', [number('count', 'Words', 7, { min: 3, max: 30 }), field('separator', 'Separator', '-')], async ({ count, separator }) => {
  const { wordlist } = await import('@scure/bip39/wordlists/english.js');
  return { stats: { Words: count, 'Random bits': 11 * count }, text: Array.from({ length: count }, () => wordlist[randomInt(wordlist.length)]).join(separator) };
});
tools['random-string'] = tool('Generate uniformly random strings from a custom alphabet.', [lengthField, field('alphabet', 'Alphabet', 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'), countField], ({ length, alphabet, count }) => {
  const chars = [...new Set(alphabet)];
  if (chars.length < 2) throw new Error('Enter at least two different characters.');
  return Array.from({ length: count }, () => gen(chars, length)).join('\n');
});
tools['pin-generator'] = tool('Generate secure random numeric PINs, including leading zeroes.', [{ ...lengthField, value: 6, max: 30 }, countField], ({ length, count }) => Array.from({ length: count }, () => gen(alphabetSets.digits, length)).join('\n'));
for (const [id, format] of [['random-hex', 'Hex'], ['random-base64', 'Base64'], ['secret-generator', 'Base64URL']]) {
  tools[id] = tool('Generate random bytes and encode them for local use.', [number('count', 'Random bytes', 32, { min: 1, max: 4096 }), choice('format', 'Encoding', ['Hex', 'Base64', 'Base64URL'], format)], ({ count, format }) => {
    const bytes = random(count);
    return { stats: { Bytes: count, 'Random bits': count * 8 }, text: format === 'Hex' ? asHex(bytes) : format === 'Base64' ? toBase64(bytes) : base64url(bytes) };
  });
}

async function hashFunctions() {
  const [{ sha224, sha256, sha384, sha512 }, { sha1, md5 }, { hmac }, { sha3_256, sha3_512 }] = await Promise.all([
    import('@noble/hashes/sha2.js'), import('@noble/hashes/legacy.js'), import('@noble/hashes/hmac.js'), import('@noble/hashes/sha3.js'),
  ]);
  return { hashes: { 'SHA-256': sha256, 'SHA-512': sha512, 'SHA-384': sha384, 'SHA-224': sha224, 'SHA-1': sha1, MD5: md5, 'SHA3-256': sha3_256, 'SHA3-512': sha3_512 }, hmac };
}
for (const id of ['hash-generator', 'file-hash']) {
  tools[id] = tool('Generate a checksum or HMAC from local data.', [id === 'file-hash' ? files() : text(), choice('algorithm', 'Algorithm', ['SHA-256', 'SHA-512', 'SHA-384', 'SHA-224', 'SHA-1', 'MD5', 'SHA3-256', 'SHA3-512']), secretField, field('expected', 'Expected hex digest (optional)')], async ({ files, input, algorithm, secret, expected }) => {
    const { hashes, hmac } = await hashFunctions();
    const engine = secret ? hmac.create(hashes[algorithm], utf8(secret)) : hashes[algorithm].create();
    if (id === 'file-hash') {
      const source = requireFile(files);
      for await (const chunk of source.stream()) engine.update(chunk);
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
for (const id of ['jwt-decoder', 'jwt-inspect']) {
  tools[id] = tool('Decode JWT claims and optionally verify an HMAC signature.', [tokenField, { ...secretField, label: 'Verification secret (optional)' }], async ({ token, secret }) => {
    const parts = token.trim().split('.');
    if (parts.length !== 3) throw new Error('Enter a compact JWT with three parts.');
    const [header, payload] = parts.slice(0, 2).map(part => JSON.parse(decoder.decode(fromBase64(part))));
    const stats = { Algorithm: header.alg || 'Unknown', Signature: 'Unverified' };
    if (typeof payload.exp === 'number') {
      stats.Expired = payload.exp * 1000 <= Date.now() ? 'Yes' : 'No';
      const date = new Date(payload.exp * 1000);
      if (Number.isFinite(+date)) stats.Expires = date.toISOString();
    }
    if (secret) {
      const expected = await jwtSignature(header.alg, parts.slice(0, 2).join('.'), secret);
      let different = expected.length ^ parts[2].length;
      for (let i = 0; i < expected.length; i++) different |= expected.charCodeAt(i) ^ (parts[2].charCodeAt(i) || 0);
      stats.Signature = different === 0 ? 'Valid' : 'Invalid';
    }
    return { stats, text: pretty({ header, payload }) };
  });
}
tools['jwt-generator'] = tool('Create a JWT signed locally with an HMAC secret.', [text('payload', 'JSON claims', '{"sub":"local-user"}'), secretField, choice('algorithm', 'Algorithm', Object.keys(jwtAlgs)), number('expires', 'Expires in minutes (0 to use claims as given)', 60, { min: 0 })], async ({ payload, secret, algorithm, expires }) => {
  if (secret.length < 32) throw new Error('Use a random secret with at least 32 characters.');
  const claims = JSON.parse(payload);
  if (!claims || typeof claims !== 'object' || Array.isArray(claims)) throw new Error('Enter a JSON object for the claims.');
  if (expires) claims.exp = Math.floor(Date.now() / 1000) + expires * 60;
  const content = [base64url(utf8(JSON.stringify({ alg: algorithm, typ: 'JWT' }))), base64url(utf8(JSON.stringify(claims)))].join('.');
  return content + '.' + await jwtSignature(algorithm, content, secret);
});
function base32(secret) {
  const value = secret.replace(/[\s=-]/g, '').toUpperCase();
  if (/[^A-Z2-7]/.test(value) || value.length < 8) throw new Error('Enter a Base32 TOTP secret.');
  const words = [...value].map(char => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char).toString(2).padStart(5, '0')).join('');
  return Uint8Array.from(words.match(/.{8}/g) || [], part => parseInt(part, 2));
}
tools['totp-generator'] = tool('Generate the current time-based one-time password.', [secretField, choice('algorithm', 'Algorithm', ['SHA-1', 'SHA-256', 'SHA-512']), number('period', 'Period (seconds)', 30, { min: 5, max: 300 }), number('digits', 'Digits', 6, { min: 6, max: 8 })], async ({ secret, algorithm, period, digits }) => {
  const { hashes, hmac } = await hashFunctions();
  const now = Math.floor(Date.now() / 1000);
  const counter = new Uint8Array(8);
  new DataView(counter.buffer).setBigUint64(0, BigInt(Math.floor(now / period)));
  const digest = hmac(hashes[algorithm], base32(secret), counter);
  const offset = digest.at(-1) & 15;
  const value = new DataView(digest.buffer, digest.byteOffset, digest.byteLength).getUint32(offset) & 0x7fffffff;
  return { stats: { 'Seconds remaining at generation': period - now % period }, text: String(value % 10 ** digits).padStart(digits, '0') };
});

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
async function unlock(payload, secret) {
  const offset = signature.length;
  if (payload.length < offset + 44 || signature.some((byte, i) => payload[i] !== byte)) throw new Error('This input does not have the LocalKit encryption format.');
  try { return (await makeCipher(secret, payload.slice(offset, offset + 16), payload.slice(offset + 16, offset + 28))).decrypt(payload.slice(offset + 28)); }
  catch { throw new Error('The passphrase is incorrect or the encrypted data was changed.'); }
}
for (const id of ['encrypt-text', 'decrypt-text', 'encrypt-file', 'decrypt-file']) {
  const encrypt = id.startsWith('encrypt'), fileMode = id.endsWith('file');
  tools[id] = tool(encrypt ? 'Encrypt private data with AES-256-GCM and a passphrase.' : 'Decrypt data created by LocalKit using its passphrase.', [fileMode ? files() : text('input', encrypt ? 'Plaintext' : 'Encrypted Base64'), { ...secretField, label: 'Passphrase' }], async ({ input, files, secret }, { progress }) => {
    const source = fileMode ? requireFile(files) : null;
    if (!secret) throw new Error('Enter the passphrase.');
    progress('Deriving the encryption key…');
    const payload = fileMode ? await bytesOf(source) : encrypt ? utf8(input) : fromBase64(input);
    const result = await (encrypt ? lock(payload, secret) : unlock(payload, secret));
    if (!fileMode) return encrypt ? toBase64(result) : decoder.decode(result);
    return { files: [download(encrypt ? source.name + '.lkit' : source.name.replace(/\.lkit$/i, '') + (/\.lkit$/i.test(source.name) ? '' : '.decrypted'), result)] };
  });
}

const derPrefix = {
  public: Uint8Array.of(48, 42, 48, 5, 6, 3, 43, 101, 112, 3, 33, 0),
  private: Uint8Array.of(48, 46, 2, 1, 0, 48, 5, 6, 3, 43, 101, 112, 4, 34, 4, 32),
};
const pem = (label, bytes) => `-----BEGIN ${label}-----\n${toBase64(bytes).match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`;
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
tools['ssh-key-generator'] = tool('Generate an Ed25519 key pair in OpenSSH format.', [field('comment', 'Key comment', 'localkit')], async ({ comment }) => {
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
});
async function rsa(bits, signal) {
  if (crypto.subtle) {
    const key = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: bits, publicExponent: Uint8Array.of(1, 0, 1), hash: 'SHA-256' }, true, ['sign', 'verify']);
    return [pem('PUBLIC KEY', new Uint8Array(await crypto.subtle.exportKey('spki', key.publicKey))), pem('PRIVATE KEY', new Uint8Array(await crypto.subtle.exportKey('pkcs8', key.privateKey)))];
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./rsa-worker.js', import.meta.url), { type: 'module' });
    const timer = setTimeout(() => finish(new Error('Key generation timed out.')), 120000);
    const abort = () => finish(new Error('Key generation was cancelled.'));
    function finish(error, output) {
      worker.terminate();
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve(output);
    }
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = () => finish(new Error('The key generation worker could not start.'));
    worker.onmessage = ({ data }) => finish(data.error && new Error(data.error), data.output);
    worker.postMessage(bits);
  });
}
for (const id of ['key-pair-generator', 'rsa-key-generator']) {
  tools[id] = tool('Generate a local public and private key pair in PEM format.', [choice('algorithm', 'Key type', ['Ed25519', 'RSA 2048', 'RSA 3072', 'RSA 4096'], id === 'rsa-key-generator' ? 'RSA 2048' : 'Ed25519')], async ({ algorithm }, { progress, signal }) => {
    progress('Generating key material…');
    let pair;
    if (algorithm === 'Ed25519') {
      const [secret, publicKey] = await ed25519Pair();
      pair = [pem('PUBLIC KEY', concat(derPrefix.public, publicKey)), pem('PRIVATE KEY', concat(derPrefix.private, secret))];
    } else pair = await rsa(Number(algorithm.split(' ')[1]), signal);
    return { text: pair[0], note: 'The private key is exported without a passphrase.', files: [download('public.pem', pair[0], 'text/plain'), download('private.pem', pair[1], 'text/plain')] };
  });
}
