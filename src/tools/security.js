import { text, field, number, files, choice, toggle, tool, asHex, fromBase64, fromHex, toBase64, base64url, bytesOf, requireFile, download, decoder, utf8, pretty, randomInt, lines } from './schema.js';
import { packageFiles } from './files.js';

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

const sampleCert = `-----BEGIN CERTIFICATE-----
MIIC/jCCAeagAwIBAgIBATANBgkqhkiG9w0BAQsFADArMRYwFAYDVQQDEw1leGFt
cGxlLmxvY2FsMREwDwYDVQQKEwhMb2NhbEtpdDAeFw0yNjAxMDEwMDAwMDBaFw0y
NzAxMDEwMDAwMDBaMCsxFjAUBgNVBAMTDWV4YW1wbGUubG9jYWwxETAPBgNVBAoT
CExvY2FsS2l0MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAlhpcYd3S
ruR8gEjIXzKlhvqp1keWc/DnIbloYaUKLLr16EVTvhnJs8ZNw2mS2Cbc9GPAYyyf
Sc+P1I2q2ZA1ssAPc5TSEJg5UZrbAiArHGTHNjNXrIG+fOTf18MThOHv9YEg3Ul5
CAQjSi0rfZ6jZxxYnla0udBVDRV61xBeY1X0OK9M8bc58HCvpSSQWPTDG1UZhULS
VanV0Ew+DYw4MZ9Uq9nJRkaP6HAWXjvxokyKaKdQCYBNH4fQIk7Ok/XRaPIyeb+u
PhjAL0rR07kdN/bLDEcbq0XtOLOZONXtWLwZ2Qeqywpg0/gqHan2q/CDzb8VFNvV
BE4a4LSi1jJFcwIDAQABoy0wKzAeBgNVHREEFzAVgg1leGFtcGxlLmxvY2FshwTA
qAEUMAkGA1UdEwQCMAAwDQYJKoZIhvcNAQELBQADggEBAH9P+6c7EEbv1VFJ/1wc
87QErVnbSOsxU0jrdLyIpxNfvZZa3t/5ARawvbIIF0LSr+13OwPpVPSp7SLP6rPV
uJ7lbflBRPi2Fmi+VopAryOp5xY25wnEjNalEU04MKfarBIdAOJO+5lZQFko0lv1
AUJvp6OMpV/xEa4FR1FClepdy6PMrkxZed3uHTyKxPNEGNhj2wEoAnErWicKDD7t
GiBi/l6nTKHbLc/W6uC3MTd4P7JxZqNSeIBVeTwx1xLlz19tFW6VkWsHGLSQkcUg
i+y/2mJL82JHo/MzJolE4LS/RXUVunyDzscVV8dyiU+AcY/lkQmAWUXQa1wxaHHF
ldc=
-----END CERTIFICATE-----
`;
const forgeModule = () => import('node-forge').then(module => module.default || module);
const pemBlocks = value => [...value.matchAll(/-----BEGIN ([^-]+)-----([\s\S]+?)-----END \1-----/g)].map(match => ({ label: match[1].trim(), pem: match[0] }));
function certName(attributes) {
  return attributes.map(attr => `${attr.shortName || attr.name}=${attr.value}`).join(', ');
}
async function loadCerts({ input, files: chosen }) {
  const forge = await forgeModule();
  const file = chosen?.[0];
  const source = file && /\.(pem|crt|cer|txt)$/i.test(file.name) ? await file.text() : input;
  const blocks = pemBlocks(source).filter(block => block.label === 'CERTIFICATE');
  const certs = [];
  for (const block of blocks) {
    try { certs.push(forge.pki.certificateFromPem(block.pem)); } catch { /* Skip blocks that do not parse; counted by caller. */ }
  }
  if (file && /\.der$/i.test(file.name)) {
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(await bytesOf(file).then(bytes => Array.from(bytes, byte => String.fromCharCode(byte)).join(''))));
    certs.push(forge.pki.certificateFromAsn1(asn1));
  }
  return { forge, certs, blocks };
}
function certFingerprints(forge, cert) {
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  const colon = hex => hex.match(/../g).join(':').toUpperCase();
  const digest = algorithm => {
    const md = algorithm === 'sha1' ? forge.md.sha1.create() : forge.md.sha256.create();
    md.update(der, 'raw');
    return colon(md.digest().toHex());
  };
  return { sha1: digest('sha1'), sha256: digest('sha256') };
}
async function certSource(values) {
  const file = values.files?.[0];
  return file && /\.(pem|crt|cer|der|txt)$/i.test(file.name) ? file : null;
}
const certFields = [text('input', 'PEM certificate or bundle', sampleCert), files('.pem,.crt,.cer,.der', false, 'Open certificate file')];
tools['cert-inspector'] = tool('Inspect X.509 certificates: subject, issuer, validity, SANs and fingerprints.', certFields, async values => {
  const { forge, certs, blocks } = await loadCerts(values);
  const file = await certSource(values);
  void file;
  if (!certs.length) throw new Error('No certificates were found. Paste a PEM block or choose a .pem, .crt, .cer or .der file.');
  const details = [];
  for (const cert of certs) {
    const san = cert.getExtension('subjectAltName')?.altNames || [];
    const key = cert.publicKey;
    details.push({
      cert,
      san: san.map(alt => alt.type === 2 ? 'DNS:' + alt.value : alt.type === 7 ? 'IP:' + alt.ip : alt.value).join(', ') || '—',
      keyInfo: key?.n ? `RSA ${key.n.bitLength()} bit` : key?.curve?.name || 'Ed25519 or EC',
      fingerprints: certFingerprints(forge, cert),
    });
  }
  const first = details[0];
  const rows = details.map(({ cert, san, keyInfo }) => [certName(cert.subject.attributes), cert.validity.notAfter.toISOString().slice(0, 10), san]);
  return {
    stats: {
      Certificates: certs.length, Blocks: blocks.length,
      Subject: certName(first.cert.subject.attributes),
      Issuer: certName(first.cert.issuer.attributes),
      'Not before': first.cert.validity.notBefore.toISOString().slice(0, 10),
      'Not after': first.cert.validity.notAfter.toISOString().slice(0, 10),
      'Days left': Math.round((first.cert.validity.notAfter - Date.now()) / 86400000),
      'Is CA': first.cert.getExtension('basicConstraints')?.cA ? 'Yes' : 'No',
      'Key': first.keyInfo,
      'SHA-1 fingerprint': first.fingerprints.sha1,
      'SHA-256 fingerprint': first.fingerprints.sha256,
    },
    table: { headers: ['Subject', 'Expires', 'SANs'], rows },
  };
});
tools['pem-der-converter'] = tool('Convert PEM blocks to DER bytes, or DER bytes back to PEM.', [choice('mode', 'Direction', ['PEM to DER', 'DER to PEM']), text('input', 'PEM text (or DER hex)', sampleCert), field('label', 'PEM label', 'CERTIFICATE'), files('.pem,.crt,.cer,.der', false, 'Open file')], async ({ mode, input, label, files: chosen }) => {
  const file = await certSource({ files: chosen });
  if (mode === 'PEM to DER') {
    const source = file && !/\.der$/i.test(file.name) ? await file.text() : input;
    const blocks = pemBlocks(source);
    if (!blocks.length) throw new Error('No PEM blocks were found in the input.');
    const outputs = blocks.map((block, index) => {
      const der = fromBase64(block.pem.replace(/-----[^-]+-----/g, '').replace(/\s/g, ''));
      return download(`${block.label.toLowerCase().replaceAll(' ', '-')}${blocks.length > 1 ? '-' + (index + 1) : ''}.der`, der);
    });
    return { stats: { Blocks: blocks.length }, files: outputs, text: outputs.map(output => output.name).join('\n') };
  }
  const bytes = file && /\.der$/i.test(file.name) ? await bytesOf(file) : fromHex(input);
  const cleanLabel = (label.trim() || 'CERTIFICATE').toUpperCase();
  const textOut = pem(cleanLabel, bytes);
  return { text: textOut, files: [download(cleanLabel.toLowerCase().replaceAll(' ', '-') + '.pem', textOut, 'text/plain')] };
});
tools['cert-chain-sorter'] = tool('Order a certificate bundle from leaf to root and report expiry.', certFields, async values => {
  const { forge, certs } = await loadCerts(values);
  if (!certs.length) throw new Error('No certificates were found in the bundle.');
  const subjectOf = cert => certName(cert.subject.attributes);
  const issuerOf = cert => certName(cert.issuer.attributes);
  const remaining = [...certs];
  const ordered = [];
  let leaf = remaining.find(cert => !remaining.some(other => other !== cert && subjectOf(other) === issuerOf(cert))) || remaining[0];
  while (leaf) {
    ordered.push(leaf);
    remaining.splice(remaining.indexOf(leaf), 1);
    leaf = remaining.find(cert => subjectOf(cert) === issuerOf(ordered[ordered.length - 1]));
  }
  ordered.push(...remaining);
  const rows = ordered.map((cert, index) => [index + 1, subjectOf(cert), issuerOf(cert), cert.validity.notAfter.toISOString().slice(0, 10), Math.round((cert.validity.notAfter - Date.now()) / 86400000)]);
  const bundle = ordered.map(cert => forge.pki.certificateToPem(cert)).join('');
  return { stats: { Certificates: ordered.length }, table: { headers: ['#', 'Subject', 'Issuer', 'Expires', 'Days left'], rows }, text: bundle, files: [download('chain.pem', bundle, 'text/plain')] };
});
tools['pem-bundle-splitter'] = tool('Split a PEM bundle into one file per block, delivered as a ZIP.', [text('input', 'PEM bundle', sampleCert + pem('PRIVATE KEY', utf8('not-a-real-key'))), files('.pem,.crt,.key,.txt', false, 'Open PEM file')], async ({ input, files: chosen }) => {
  const file = chosen?.[0];
  const source = file && /\.(pem|crt|key|txt)$/i.test(file.name) ? await file.text() : input;
  const blocks = pemBlocks(source);
  if (!blocks.length) throw new Error('No PEM blocks were found.');
  const { packageFiles } = await import('./files.js');
  const counts = {};
  const items = blocks.map(block => {
    const base = block.label.toLowerCase().replaceAll(' ', '-');
    counts[base] = (counts[base] || 0) + 1;
    return { name: `${base}${blocks.filter(item => item.label === block.label).length > 1 ? '-' + counts[base] : ''}.pem`, blob: new Blob([block.pem], { type: 'text/plain' }) };
  });
  return { stats: { Blocks: blocks.length }, table: { headers: ['Label', 'File'], rows: blocks.map((block, index) => [block.label, items[index].name]) }, files: [await packageFiles(items, 'pem-blocks')] };
});
tools['cert-expiry-report'] = tool('Report expiry dates for every certificate in a bundle, soonest first.', certFields, async values => {
  const { certs } = await loadCerts(values);
  if (!certs.length) throw new Error('No certificates were found.');
  const rows = certs.map(cert => {
    const days = Math.round((cert.validity.notAfter - Date.now()) / 86400000);
    return [certName(cert.subject.attributes), cert.validity.notAfter.toISOString().slice(0, 10), days, days < 0 ? 'Expired' : days <= 30 ? 'Expiring soon' : 'Valid'];
  }).sort((a, b) => a[2] - b[2]);
  return { stats: { Certificates: rows.length, Expired: rows.filter(row => row[3] === 'Expired').length, 'Expiring within 30 days': rows.filter(row => row[3] === 'Expiring soon').length }, table: { headers: ['Subject', 'Expires', 'Days left', 'Status'], rows } };
});

function parseSanList(value) {
  return value.split(/[\n,]+/).map(entry => entry.trim()).filter(Boolean).map(entry => {
    if (/^IP:/i.test(entry)) return { type: 7, ip: entry.slice(3) };
    if (/^DNS:/i.test(entry)) return { type: 2, value: entry.slice(4) };
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(entry)) return { type: 7, ip: entry };
    return { type: 2, value: entry };
  });
}
const certSubjectFields = [
  field('commonName', 'Common name', 'example.local'),
  field('organization', 'Organization (optional)', 'LocalKit Lab'),
  text('sans', 'Subject alternative names, one per line', 'example.local\n192.168.1.20'),
  choice('bits', 'Key size', ['2048', '4096']),
];
tools['csr-generator'] = tool('Generate an RSA key pair and a certificate signing request.', certSubjectFields, async ({ commonName, organization, sans, bits }, { progress } = {}) => {
  progress?.('Generating RSA key pair. Larger keys take longer…');
  const forge = await forgeModule();
  const keys = forge.pki.rsa.generateKeyPair(Number(bits));
  const csr = forge.pki.createCertificationRequest();
  csr.publicKey = keys.publicKey;
  csr.setSubject([{ name: 'commonName', value: commonName.trim() }, ...(organization.trim() ? [{ name: 'organizationName', value: organization.trim() }] : [])]);
  csr.setAttributes([{ name: 'extensionRequest', extensions: [{ name: 'subjectAltName', altNames: parseSanList(sans) }] }]);
  csr.sign(keys.privateKey, forge.md.sha256.create());
  const csrPem = forge.pki.certificationRequestToPem(csr);
  const keyPem = forge.pki.privateKeyToPem(keys.privateKey);
  return { text: csrPem, files: [download('request.csr.pem', csrPem, 'text/plain'), download('private-key.pem', keyPem, 'text/plain')], note: 'The private key is exported without a passphrase. Keep it secret.' };
});
tools['self-signed-certificate'] = tool('Issue a self-signed certificate (or a small CA) for LAN testing.', [...certSubjectFields, number('days', 'Validity (days)', 365, { min: 1, max: 3650 }), toggle('isCa', 'CA certificate', false)], async ({ commonName, organization, sans, bits, days, isCa }, { progress } = {}) => {
  progress?.('Generating key pair and signing certificate…');
  const forge = await forgeModule();
  const keys = forge.pki.rsa.generateKeyPair(Number(bits));
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = asHex(random(8));
  cert.validity.notBefore = new Date(Date.now() - 60000);
  cert.validity.notAfter = new Date(Date.now() + Number(days) * 86400000);
  const attrs = [{ name: 'commonName', value: commonName.trim() }, ...(organization.trim() ? [{ name: 'organizationName', value: organization.trim() }] : [])];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: Boolean(isCa) },
    { name: 'keyUsage', keyCertSign: Boolean(isCa), digitalSignature: !isCa, nonRepudiation: !isCa, keyEncipherment: !isCa },
    { name: 'extKeyUsage', serverAuth: !isCa, clientAuth: !isCa },
    { name: 'subjectAltName', altNames: parseSanList(sans) },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const certPem = forge.pki.certificateToPem(cert);
  const keyPem = forge.pki.privateKeyToPem(keys.privateKey);
  return { text: certPem, files: [download('certificate.pem', certPem, 'text/plain'), download('private-key.pem', keyPem, 'text/plain')], note: isCa ? 'This is a CA certificate. Install it as a trusted root only on your own devices.' : 'Self-signed certificates warn in browsers until you trust them or terminate TLS with a real CA.', stats: { 'Not after': cert.validity.notAfter.toISOString().slice(0, 10), 'Is CA': isCa ? 'Yes' : 'No' } };
});

const sampleMnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
tools['bip39-validator'] = tool('Validate a BIP39 mnemonic phrase and report its entropy size.', [text('input', 'Mnemonic phrase', sampleMnemonic)], async ({ input }) => {
  const words = input.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const { wordlist } = await import('@scure/bip39/wordlists/english.js');
  const { validateMnemonic } = await import('@scure/bip39');
  const valid = [12, 15, 18, 21, 24].includes(words.length) && validateMnemonic(input.trim().toLowerCase(), wordlist);
  if (!valid) throw new Error('This is not a valid BIP39 phrase. Check spelling, word count, and the checksum word.');
  return { stats: { Words: words.length, 'Entropy bits': (words.length * 11 * 32) / 33, Strength: `${(words.length * 11 * 32) / 33}-bit seed` }, text: 'Valid BIP39 mnemonic.' };
});
tools['bip39-seed'] = tool('Derive the BIP39 seed from a mnemonic and optional passphrase.', [text('input', 'Mnemonic phrase', sampleMnemonic), field('passphrase', 'Passphrase (optional)', '', 'password')], async ({ input, passphrase }) => {
  const { mnemonicToSeed } = await import('@scure/bip39');
  const seed = await mnemonicToSeed(input.trim().toLowerCase(), passphrase);
  return { stats: { 'Seed bytes': seed.length }, text: asHex(seed), files: [download('seed.hex.txt', asHex(seed) + '\n', 'text/plain')], note: 'The seed is equivalent to the wallet. Keep it offline.' };
});
tools['mnemonic-backup-sheet'] = tool('Render a printable numbered backup sheet for a mnemonic phrase.', [text('input', 'Mnemonic phrase', sampleMnemonic), field('title', 'Sheet title', 'Recovery phrase backup'), field('footerText', 'Footer text (optional)'), field('watermarkText', 'Watermark text (optional)')], async ({ input, title, footerText, watermarkText }) => {
  const words = input.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (![12, 15, 18, 21, 24].includes(words.length)) throw new Error('Enter a phrase of 12, 15, 18, 21, or 24 words.');
  const { PDFDocument, StandardFonts, degrees, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595, 842]);
  if (watermarkText?.trim()) {
    const size = 44;
    const textWidth = bold.widthOfTextAtSize(watermarkText.trim(), size);
    page.drawText(watermarkText.trim(), { x: (595 - textWidth) / 2, y: 421, size, font: bold, color: rgb(0.5, 0.53, 0.5), opacity: 0.07, rotate: degrees(35) });
  }
  page.drawText((title || '').trim() || 'Recovery phrase backup', { x: 48, y: 780, size: 20, font: bold, color: rgb(0.1, 0.1, 0.1) });
  page.drawText('Write the words in order. Store offline. Never photograph or upload this sheet.', { x: 48, y: 758, size: 10, font, color: rgb(0.4, 0.1, 0.1) });
  words.forEach((word, index) => {
    const column = index % 3, row = Math.floor(index / 3);
    const x = 48 + column * 170, y = 720 - row * 34;
    page.drawText(`${index + 1}.  ${word}`, { x, y, size: 13, font, color: rgb(0, 0, 0) });
  });
  page.drawText('Anyone with these words controls the wallet.', { x: 48, y: 120, size: 10, font, color: rgb(0.4, 0.1, 0.1) });
  if (footerText?.trim()) page.drawText(footerText.trim(), { x: 48, y: 72, size: 10, font, color: rgb(0.35, 0.35, 0.35) });
  const bytes = await doc.save();
  return { stats: { Words: words.length }, files: [download('mnemonic-backup.pdf', bytes, 'application/pdf')] };
});

tools['openpgp-tool'] = tool('Encrypt and decrypt PGP messages with a passphrase, or inspect an OpenPGP key.', [choice('mode', 'Operation', ['Encrypt', 'Decrypt', 'Inspect key']), text('input', 'Message or armored key', 'Meet at the lab at noon.'), field('passphrase', 'Passphrase', 'localkit-test-passphrase', 'password'), text('key', 'Armored public or private key (inspect mode)', '')], async ({ mode, input, passphrase, key }) => {
  const openpgp = await import('openpgp');
  if (mode === 'Inspect key') {
    const armored = key.trim();
    if (!armored.includes('BEGIN PGP')) throw new Error('Paste an armored OpenPGP key.');
    const isPrivate = armored.includes('BEGIN PGP PRIVATE KEY BLOCK');
    const parsed = isPrivate ? await openpgp.readPrivateKey({ armoredKey: armored }) : await openpgp.readKey({ armoredKey: armored });
    const users = parsed.users.map(user => user.userID?.userID || '—');
    return { stats: { Type: isPrivate ? 'Private key' : 'Public key', Fingerprint: parsed.getFingerprint(), 'Key ID': parsed.getKeyID().toHex(), Users: users.join(', ') || '—' }, text: parsed.getFingerprint() };
  }
  if (mode === 'Encrypt') {
    if (!passphrase) throw new Error('Enter a passphrase for symmetric encryption.');
    const encrypted = await openpgp.encrypt({ message: await openpgp.createMessage({ text: input }), passwords: [passphrase] });
    return { text: encrypted, files: [download('message.asc', encrypted, 'text/plain')] };
  }
  if (!input.includes('BEGIN PGP MESSAGE')) throw new Error('Paste an armored PGP message to decrypt.');
  const message = await openpgp.readMessage({ armoredMessage: input.trim() });
  const { data } = await openpgp.decrypt({ message, passwords: [passphrase] });
  return { text: String(data) };
});

const secretPatterns = [
  ['Private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/g, 'Critical'],
  ['AWS access key ID', /\bAKIA[0-9A-Z]{16}\b/g, 'Critical'],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/g, 'Critical'],
  ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, 'High'],
  ['JWT', /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, 'High'],
  ['Connection string password', /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s:@/]+:[^\s@/]+@/gi, 'High'],
  ['Password assignment', /\b(?:password|passwd|pwd|secret|api[_-]?key|token)\b\s*[:=]\s*['"][^'"]{4,}['"]/gi, 'Medium'],
];
function scanText(source, location = 'input') {
  const findings = [];
  let redacted = source;
  for (const [type, pattern, severity] of secretPatterns) {
    for (const match of source.matchAll(pattern)) {
      const value = match[0];
      findings.push([type, location, value.length > 14 ? value.slice(0, 6) + '…' + value.slice(-4) : '…', severity]);
      redacted = redacted.replaceAll(value, `[REDACTED ${type}]`);
    }
  }
  return { findings, redacted };
}
tools['secret-scanner'] = tool('Scan text or a ZIP archive for leaked keys, tokens and passwords.', [choice('mode', 'Source', ['Text', 'ZIP archive']), text('input', 'Text to scan', 'DATABASE_URL=postgres://app:s3cret@db.local/app\naws_key = AKIAIOSFODNN7EXAMPLE\nregular line\n'), files('application/zip,.zip', false, 'ZIP archive to scan')], async ({ mode, input, files: chosen }) => {
  if (mode === 'ZIP archive') {
    const file = requireFile(chosen, 'ZIP archive');
    const { ZipReader, BlobReader, TextWriter } = await import('@zip.js/zip.js');
    const reader = new ZipReader(new BlobReader(file));
    try {
      const findings = [], scanned = [];
      for (const entry of await reader.getEntries()) {
        if (entry.directory || entry.uncompressedSize > 5 * 1024 ** 2 || /\.(png|jpe?g|gif|webp|pdf|zip|gz|woff2?|exe|bin)$/i.test(entry.filename)) continue;
        const text = await entry.getData(new TextWriter()).catch(() => '');
        if (!text) continue;
        scanned.push(entry.filename);
        findings.push(...scanText(text, entry.filename).findings);
      }
      return { stats: { 'Files scanned': scanned.length, Findings: findings.length }, table: findings.length ? { headers: ['Type', 'Location', 'Preview', 'Severity'], rows: findings } : undefined, text: findings.length ? undefined : 'No secrets matched the built-in patterns. This is not a guarantee of cleanliness.' };
    } finally { await reader.close(); }
  }
  const { findings, redacted } = scanText(input);
  return { stats: { Findings: findings.length }, table: findings.length ? { headers: ['Type', 'Location', 'Preview', 'Severity'], rows: findings } : undefined, text: redacted, files: findings.length ? [download('redacted.txt', redacted, 'text/plain')] : [] };
});
tools['breach-corpus-checker'] = tool('Check passwords or hashes against a SHA-256 hash corpus you supply locally.', [text('input', 'Passwords or SHA-256 hashes, one per line', 'password\nhunter2\n5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8'), text('corpus', 'Known-breached SHA-256 hashes, one per line', '5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8')], async ({ input, corpus }) => {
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
});

tools['metadata-scrubber'] = tool('Remove metadata from images, PDFs and Office files in one pass.', [files('', true, 'Choose files to scrub')], async ({ files: chosen }) => {
  if (!chosen?.length) throw new Error('Choose a file to continue.');
  const items = chosen;
  const outputs = [], rows = [];
  for (const file of items) {
    const ext = file.name.split('.').at(-1).toLowerCase();
    try {
      if (file.type.startsWith('image/') && !file.name.toLowerCase().endsWith('.svg')) {
        const { removeImageMetadata } = await import('../image-metadata.js');
        const stripped = await removeImageMetadata(file);
        const blob = stripped.blob || stripped;
        outputs.push(download(file.name, blob));
        rows.push([file.name, 'Image metadata stripped']);
      } else if (ext === 'pdf' || file.type === 'application/pdf') {
        const { PDFDocument } = await import('pdf-lib');
        const doc = await PDFDocument.load(await bytesOf(file), { ignoreCreationDate: true });
        doc.setTitle(''); doc.setAuthor(''); doc.setSubject(''); doc.setKeywords([]); doc.setProducer(''); doc.setCreator('');
        outputs.push(download(file.name, await doc.save(), 'application/pdf'));
        rows.push([file.name, 'Document information cleared']);
      } else if (['docx', 'xlsx', 'pptx', 'odt'].includes(ext)) {
        const { ZipReader, BlobReader, ZipWriter, BlobWriter, TextReader, Uint8ArrayReader } = await import('@zip.js/zip.js');
        const reader = new ZipReader(new BlobReader(file));
        const writer = new ZipWriter(new BlobWriter(file.type || 'application/octet-stream'));
        const emptyCore = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"></cp:coreProperties>';
        for (const entry of await reader.getEntries()) {
          if (/docProps\/(custom\.xml|thumbnail\.jpeg)$/i.test(entry.filename) || entry.filename === 'meta.xml') continue;
          if (/docProps\/core\.xml$/i.test(entry.filename)) { await writer.add(entry.filename, new TextReader(emptyCore)); continue; }
          if (entry.directory) continue;
          const data = await entry.getData(new BlobWriter());
          await writer.add(entry.filename, new BlobReader(data));
        }
        await reader.close();
        const packed = await writer.close();
        outputs.push(download(file.name, packed, file.type || 'application/zip'));
        rows.push([file.name, 'Core properties cleared']);
        void Uint8ArrayReader;
      } else {
        outputs.push(download(file.name, file));
        rows.push([file.name, 'Passed through (no stripper for this type)']);
      }
    } catch (error) {
      rows.push([file.name, 'Failed: ' + error.message]);
    }
  }
  return { stats: { Files: items.length, Scrubbed: rows.filter(([, state]) => !state.startsWith('Failed') && !state.startsWith('Passed')).length }, table: { headers: ['File', 'Result'], rows }, files: outputs };
});
tools['gps-map-plot'] = tool('Plot GPS coordinates from photos on a static offline map canvas.', [files('image/*', true, 'Choose photos with EXIF GPS')], async ({ files: chosen }, { progress }) => {
  if (!chosen?.length) throw new Error('Choose a photo to continue.');
  const items = chosen;
  const { parse } = await import('exifr');
  const points = [];
  for (const [index, file] of items.entries()) {
    progress?.(`Reading photo ${index + 1} of ${items.length}…`);
    const meta = await parse(file, { gps: true }).catch(() => null);
    const lat = meta?.GPSLatitude ?? meta?.gpsLatitude;
    const lon = meta?.GPSLongitude ?? meta?.gpsLongitude;
    if (typeof lat === 'number' && typeof lon === 'number') points.push({ name: file.name, lat, lon });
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
    ctx.fillText('No GPS coordinates found in these photos.', 30, 40);
  }
  const rows = points.map(point => [point.name, point.lat.toFixed(6), point.lon.toFixed(6), `https://www.openstreetmap.org/?mlat=${point.lat}&mlon=${point.lon}#map=15/${point.lat}/${point.lon}`]);
  return { canvas, stats: { Photos: items.length, 'With GPS': points.length }, table: rows.length ? { headers: ['Photo', 'Latitude', 'Longitude', 'Map link (needs network)'], rows } : undefined, text: rows.length ? undefined : 'None of these photos carried GPS coordinates. Strip them before sharing if privacy matters.' };
});
tools['pii-scanner'] = tool('Scan text for personal data (email, phone, card, SSN, IBAN, IP) and optionally redact it.', [text('input', 'Text to scan', 'Contact Ada Lovelace at ada@example.local or +1 312-555-0147.\nPayment card: 4111 1111 1111 1111\nSSN 078-05-1120, server 192.168.1.20'), toggle('redact', 'Redact matches', true)], ({ input, redact }) => {
  const luhn = digits => { let sum = 0, alt = false; for (let i = digits.length - 1; i >= 0; i--) { let d = Number(digits[i]); if (alt) { d *= 2; if (d > 9) d -= 9; } sum += d; alt = !alt; } return sum % 10 === 0; };
  const ibanValid = value => {
    let remainder = 0;
    for (const ch of value.slice(4) + value.slice(0, 4)) {
      const segment = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
      for (const digit of segment) remainder = (remainder * 10 + Number(digit)) % 97;
    }
    return remainder === 1;
  };
  const found = [];
  const add = (type, pattern, validate = () => true) => {
    for (const m of input.matchAll(pattern)) {
      const value = m[1] ?? m[0];
      if (validate(value)) found.push({ type, value, start: m.index, end: m.index + m[0].length });
    }
  };
  add('IBAN', /\b([A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,3})?)\b/g, v => ibanValid(v.replaceAll(' ', '')));
  add('Credit card', /\b((?:\d[ -]?){13,19})\b/g, v => { const d = v.replace(/[ -]/g, ''); return d.length >= 13 && luhn(d); });
  add('Email', /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g);
  add('SSN', /\b(\d{3}-\d{2}-\d{4})\b/g, v => { const [area, group, serial] = v.split('-'); return area !== '000' && area !== '666' && Number(area) < 900 && group !== '00' && serial !== '0000'; });
  add('Phone', /(\+\d{1,3}[\s-]?\(?\d{3}\)?[\s-]\d{3}[\s-]\d{4})/g);
  add('IP address', /\b(\d{1,3}(?:\.\d{1,3}){3})\b/g, v => v.split('.').every(octet => Number(octet) <= 255));
  const priority = { IBAN: 0, 'Credit card': 1, Email: 2, SSN: 3, Phone: 4, 'IP address': 5 };
  found.sort((a, b) => priority[a.type] - priority[b.type] || a.start - b.start);
  const kept = [];
  for (const item of found) if (!kept.some(k => item.start < k.end && item.end > k.start)) kept.push(item);
  kept.sort((a, b) => a.start - b.start);
  const label = { IBAN: '[IBAN]', 'Credit card': '[CARD]', Email: '[EMAIL]', SSN: '[SSN]', Phone: '[PHONE]', 'IP address': '[IP]' };
  let redacted = '', cursor = 0;
  for (const item of kept) { redacted += input.slice(cursor, item.start) + label[item.type]; cursor = item.end; }
  redacted += input.slice(cursor);
  const stats = { Matches: kept.length };
  for (const type of Object.keys(label)) { const n = kept.filter(k => k.type === type).length; if (n) stats[type] = n; }
  return { stats, table: kept.length ? { headers: ['Type', 'Value', 'Index'], rows: kept.map(k => [k.type, redact ? label[k.type] : k.value, k.start]) } : undefined, text: redact ? redacted : input };
});
tools['file-vault'] = tool('Pack files into one passphrase-encrypted vault, or open a vault back into a ZIP archive.', [choice('mode', 'Mode', ['Create vault', 'Open vault']), files('', true, 'Files to pack, or the vault file to open'), { ...secretField, label: 'Passphrase' }], async ({ mode, files: chosen, secret }) => {
  if (!secret) throw new Error('Enter the passphrase.');
  if (mode === 'Create vault') {
    const list = Array.isArray(chosen) ? chosen : chosen ? [chosen] : [];
    if (!list.length) throw new Error('Choose at least one file to pack.');
    const archive = await packageFiles(list.map(file => ({ name: file.webkitRelativePath || file.name, blob: file })), 'contents');
    const locked = await lock(new Uint8Array(await archive.blob.arrayBuffer()), secret);
    return { stats: { Files: list.length }, files: [download('vault.lkitvault', locked, 'application/octet-stream')] };
  }
  const file = requireFile(chosen, 'vault file');
  const unlocked = await unlock(new Uint8Array(await file.arrayBuffer()), secret);
  return { stats: { Bytes: unlocked.length }, files: [download('vault.zip', unlocked, 'application/zip')] };
});
const gfMul = (a, b) => { let r = 0; while (b) { if (b & 1) r ^= a; const hi = a & 0x80; a = (a << 1) & 0xff; if (hi) a ^= 0x1d; b >>= 1; } return r; };
const gfDiv = (a, b) => {
  if (!b) throw new Error('Share division by zero.');
  if (!a) return 0;
  let r = 1, base = b, exp = 254;
  while (exp) { if (exp & 1) r = gfMul(r, base); base = gfMul(base, base); exp >>= 1; }
  return gfMul(a, r);
};
const gfEval = (coeffs, x) => coeffs.reduce((acc, c) => gfMul(acc, x) ^ c, 0);
tools['shamir-secret-sharing'] = tool('Split a secret into shares where any k of n reconstruct it (Shamir over GF(256)), or combine shares back.', [choice('mode', 'Mode', ['Split secret', 'Combine shares']), text('secret', 'Secret', 'Correct horse battery staple'), number('shares', 'Total shares', 5, { min: 2, max: 255 }), number('threshold', 'Minimum to reconstruct', 3, { min: 2, max: 255 }), text('shareInput', 'Shares, one per line (combine mode)', '')], ({ mode, secret, shares, threshold, shareInput }) => {
  if (mode === 'Split secret') {
    const total = Math.floor(shares), need = Math.floor(threshold);
    if (need > total) throw new Error('Threshold cannot exceed total shares.');
    const data = utf8(secret);
    if (!data.length) throw new Error('Enter a secret.');
    const polys = [...data].map(byte => [...Array.from({ length: need - 1 }, () => random(1)[0]), byte]);
    const out = [];
    for (let x = 1; x <= total; x++) out.push(base64url(concat(Uint8Array.of(x), Uint8Array.from(polys.map(coeffs => gfEval(coeffs, x))))));
    return { stats: { Shares: total, Threshold: need }, text: out.join('\n') };
  }
  const parsed = lines(shareInput).map(line => { const trimmed = line.trim(); return trimmed ? fromBase64(trimmed + '='.repeat((4 - trimmed.length % 4) % 4)) : null; }).filter(bytes => bytes?.length > 1);
  if (parsed.length < 2) throw new Error('Paste at least two shares.');
  const width = parsed[0].length;
  if (parsed.some(share => share.length !== width)) throw new Error('Shares have inconsistent lengths.');
  const xs = parsed.map(share => share[0]);
  if (new Set(xs).size !== xs.length) throw new Error('Duplicate share coordinates.');
  const out = new Uint8Array(width - 1);
  for (let j = 1; j < width; j++) {
    let value = 0;
    parsed.forEach((share, i) => {
      let term = 1;
      parsed.forEach((other, k) => { if (k !== i) term = gfMul(term, gfDiv(xs[k], xs[i] ^ xs[k])); });
      value ^= gfMul(share[j], term);
    });
    out[j - 1] = value;
  }
  return { stats: { Shares: parsed.length, Bytes: out.length }, text: decoder.decode(out) };
});
