import test from 'node:test';
import assert from 'node:assert/strict';
import './asset-urls.mjs';
import { X509Certificate } from 'node:crypto';
import forge from 'node-forge';
import { tools } from '../../src/tools/security.js';
import { derLabel, pemBlocks, pemBytes, readCertificate, sortChain } from '../../src/shared/certificates.js';
import { readRecoveryPhrase } from '../../src/shared/recovery-phrase.js';
import { bmpNames, bytesOfPem, ed25519, issuer, leaf, leafFingerprint, makeCertificate, pkcs12, root } from '../verification/certificates.mjs';

const chosen = (name, contents) => [new File([contents], name)];
const run = (id, values) => tools[id].run({ input: 'text in the box', files: [], ...values }, { progress() {} });
const saved = (result, name) => result.files.find((file) => file.name === name).blob.text();
const read = (pem) => readCertificate(pemBytes(pemBlocks(pem)[0]));
const form = { commonName: 'x.test', organization: '', sans: 'x.test', bits: '2048', days: 30, isCa: false };

test('LK-130 the contents of a file decide how it is read, and the text box is ignored', async () => {
  for (const name of ['server.der', 'server.cer', 'server.crt', 'server']) {
    assert.equal((await run('cert-inspector', { files: chosen(name, bytesOfPem(leaf)) })).stats['SHA-256 fingerprint'], leafFingerprint);
    assert.equal((await run('cert-inspector', { files: chosen(name, leaf) })).stats['SHA-256 fingerprint'], leafFingerprint);
    assert.equal((await run('cert-expiry-report', { files: chosen(name, bytesOfPem(leaf)) })).table.rows.length, 1);
    assert.equal(await saved(await run('cert-chain-sorter', { files: chosen(name, bytesOfPem(leaf)) }), 'chain.pem'), leaf);
    for (const mode of ['PEM to DER', 'DER to PEM']) {
      assert.equal(await saved(await run('pem-der-converter', { mode, label: 'CERTIFICATE', files: chosen(name, bytesOfPem(leaf)) }), 'certificate.pem'), leaf);
      const der = await run('pem-der-converter', { mode, label: 'CERTIFICATE', files: chosen(name, leaf) });
      assert.deepEqual(Buffer.from(await der.files[0].blob.arrayBuffer()), bytesOfPem(leaf));
    }
  }
  assert.equal((await run('cert-inspector', { files: chosen('windows.pem', Buffer.from('\ufeff' + leaf, 'utf16le')) })).stats['SHA-256 fingerprint'], leafFingerprint);
});

test('LK-130 PKCS#12 files and files without certificates give an error that names the file', async () => {
  for (const id of ['cert-inspector', 'cert-chain-sorter', 'cert-expiry-report', 'pem-bundle-splitter', 'pem-der-converter']) {
    await assert.rejects(run(id, { mode: 'DER to PEM', label: '', files: chosen('bundle.p12', pkcs12) }), /bundle\.p12 is a PKCS#12 file/);
    await assert.rejects(run(id, { mode: 'PEM to DER', label: '', input: leaf, files: chosen('notes.pem', 'nothing here') }), /in notes\.pem/);
  }
});

test('LK-130 the label follows the kind of DER data', async () => {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const der = (asn1) => Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'latin1');
  const traditional = forge.pki.privateKeyToAsn1(keys.privateKey);
  assert.equal(derLabel(bytesOfPem(leaf)), 'CERTIFICATE');
  assert.equal(derLabel(der(traditional)), 'RSA PRIVATE KEY');
  assert.equal(derLabel(der(forge.pki.wrapRsaPrivateKey(traditional))), 'PRIVATE KEY');
  assert.equal(derLabel(der(forge.pki.publicKeyToAsn1(keys.publicKey))), 'PUBLIC KEY');
  assert.equal(derLabel(bytesOfPem((await run('csr-generator', form)).text)), 'CERTIFICATE REQUEST');
  assert.equal(derLabel(pkcs12), 'PKCS12');
  for (const other of ['', '0 s:CN=x', 'text', Buffer.of(0x30, 0x80), bytesOfPem(leaf).subarray(0, 90)]) assert.equal(derLabel(Buffer.from(other)), null);
  await assert.rejects(run('pem-der-converter', { mode: 'PEM to DER', input: '-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,00\n\nAAAA\n-----END RSA PRIVATE KEY-----' }), /locked with a passphrase/);
});

test('LK-130 DER to PEM converts every binary file with the typed label', async () => {
  const convert = (name, contents, values) => run('pem-der-converter', { mode: 'DER to PEM', label: 'EC PARAMETERS', files: chosen(name, contents), ...values });
  const point = Buffer.from('06082a8648ce3d030107', 'hex'); // openssl ecparam -name prime256v1 -outform DER
  const written = await saved(await convert('ecparam.der', point), 'ec-parameters.pem');
  assert.equal(written, '-----BEGIN EC PARAMETERS-----\nBggqhkjOPQMBBw==\n-----END EC PARAMETERS-----\n');
  const back = await run('pem-der-converter', { mode: 'PEM to DER', input: written });
  assert.deepEqual(Buffer.from(await back.files[0].blob.arrayBuffer()), point);
  // An OCTET STRING, a UTF8String of digits, two certificates in a row, a cut one, one with a zero byte after it.
  const der = bytesOfPem(leaf);
  for (const bytes of [Buffer.from('0403616263', 'hex'), Buffer.from('\f\n1234567890'), Buffer.concat([der, der]), der.subarray(0, 100), Buffer.concat([der, Buffer.of(0)])]) {
    assert.deepEqual(bytesOfPem((await convert('data.bin', bytes)).text), bytes);
  }
  assert.equal((await convert('digits.txt', '06 08 2a 86 48 ce 3d 03 01 07\n')).text, written);
  for (const contents of ['nothing here', leaf.slice(0, 200)]) await assert.rejects(convert('notes.pem', contents), /notes\.pem is a text file without complete PEM blocks/);
  await assert.rejects(run('pem-der-converter', { mode: 'PEM to DER', files: chosen('ecparam.der', point) }), /No PEM blocks were found in ecparam\.der/);
});

test('LK-130 line breaks after DER data are left out in every tool', async () => {
  for (const end of ['\n', '\r\n']) {
    const files = chosen('trail.der', Buffer.concat([bytesOfPem(leaf), Buffer.from(end)]));
    for (const mode of ['PEM to DER', 'DER to PEM']) assert.equal((await run('pem-der-converter', { mode, label: 'CERTIFICATE', files })).text, leaf);
    assert.equal((await run('cert-inspector', { files })).stats['SHA-256 fingerprint'], leafFingerprint);
    await assert.rejects(run('pem-der-converter', { mode: 'DER to PEM', label: '', files: chosen('trail.p12', Buffer.concat([pkcs12, Buffer.from(end)])) }), /trail\.p12 is a PKCS#12 file/);
  }
});

test('LK-130 DER to PEM without any bytes gives an error instead of an empty block', async () => {
  // DER bytes as digits or as the list of a program, typed and in a text file
  for (const digits of ['30 03 02 01 05', '0x30, 0x03, 0x02, 0x01, 0x05', '\\x30\\x03\\x02\\x01\\x05', '{ 0x30, 0x03,\n  0x02, 0x01, 0x05 };']) for (const values of [{ input: digits }, { files: chosen('a.txt', digits) }]) assert.match((await run('pem-der-converter', { mode: 'DER to PEM', label: 'X', ...values })).text, /\nMAMCAQU=\n/, digits);
  await assert.rejects(run('pem-der-converter', { mode: 'DER to PEM', label: 'X', files: chosen('notes.txt', 'nothing here') }), /notes\.txt is a text file without complete PEM blocks or hexadecimal digits/);
  for (const input of ['', ' \r\n\n', '0x']) await assert.rejects(run('pem-der-converter', { mode: 'DER to PEM', label: 'CERTIFICATE', input }), /Enter the DER bytes as hexadecimal digits, or open a file/);
  await assert.rejects(run('pem-der-converter', { mode: 'DER to PEM', label: 'CERTIFICATE', files: chosen('empty.der', '') }), /empty\.der is empty/);
});

test('LK-131 certificates with every kind of key are read, and unreadable ones are counted', async () => {
  for (const [pem, key] of [[leaf, 'EC P-256'], [ed25519, 'Ed25519'], [makeCertificate('rsa.test'), 'RSA 2048 bit']]) {
    const own = read(pem), node = new X509Certificate(pem);
    assert.equal(own.key, key);
    assert.deepEqual([+own.notBefore, +own.notAfter], [Date.parse(node.validFrom), Date.parse(node.validTo)]);
  }
  assert.deepEqual(read(leaf).alternativeNames, ['DNS:site.test', 'DNS:*.site.test', 'IP:192.168.1.20', 'IP:2001:db8::1', 'a@site.test', 'https://site.test/x', 'Directory name: CN=dir']);
  assert.equal((await run('cert-expiry-report', { input: leaf + issuer + root })).table.rows.length, 3);
  const damaged = issuer.replace(/\n.*\n/, '\n');
  const result = await run('cert-chain-sorter', { input: leaf + damaged + root });
  assert.equal(result.table.rows.length, 2);
  assert.match(result.note, /1 of 3 certificates could not be read/);
  await assert.rejects(run('cert-inspector', { input: damaged }), /cannot be read/);
  await assert.rejects(run('cert-inspector', { input: leaf.slice(0, 200) }), /incomplete/);
});

test('LK-226 a bundle in any order becomes site certificate, issuer, root', async () => {
  for (const bundle of [[leaf, issuer, root], [root, issuer, leaf], [issuer, root, leaf], [root, leaf, issuer]]) {
    assert.equal(await saved(await run('cert-chain-sorter', { input: bundle.join('') }), 'chain.pem'), leaf + issuer + root);
  }
  assert.equal((await run('cert-chain-sorter', { input: issuer + leaf })).text, leaf + issuer);
  const other = await run('cert-chain-sorter', { input: ed25519 + issuer + root + leaf });
  assert.deepEqual(other.table.rows.map((row) => row[1]), ['O=Müller GmbH, CN=site.test', 'CN=Test Issuer', 'CN=Test Root', 'CN=ed.test']);
  assert.match(other.note, /last certificate does not belong/);
  assert.equal(sortChain([read(root), read(root)]).chain.length, 1);
});

test('LK-227 LK-228 LK-480 LK-642 generated certificates', async () => {
  const serials = await Promise.all(Array.from({ length: 12 }, async () => new X509Certificate((await run('self-signed-certificate', form)).text).serialNumber));
  for (const serial of serials) assert.match(serial, /^[4-7][\dA-F]{15}$/);
  const own = new X509Certificate((await run('self-signed-certificate', { ...form, commonName: '東京.local', organization: 'Müller GmbH', sans: '[2001:db8::1]\nmünchen.local\n10.0.0.1\nDNS:*.lan' })).text);
  assert.equal(own.subject, 'CN=東京.local\nO=Müller GmbH');
  assert.equal(own.subjectAltName, 'IP Address:2001:DB8:0:0:0:0:0:1, DNS:xn--mnchen-3ya.local, IP Address:10.0.0.1, DNS:*.lan');
  const ca = await run('self-signed-certificate', { ...form, sans: '', isCa: true });
  const parsed = forge.pki.certificateFromPem(ca.text), extension = (name) => parsed.getExtension(name);
  assert.equal(extension('extKeyUsage'), null);
  assert.equal(extension('subjectAltName'), null);
  assert.ok(extension('basicConstraints').critical && extension('basicConstraints').cA);
  assert.ok(extension('keyUsage').critical && extension('keyUsage').keyCertSign && extension('keyUsage').cRLSign);
  const request = forge.pki.certificationRequestFromPem((await run('csr-generator', { ...form, sans: ' \n' })).text);
  assert.ok(request.verify());
  assert.equal(request.getAttribute({ name: 'extensionRequest' }), null);
});

test('LK-480 names that cannot be in a certificate are rejected with the reason', async () => {
  for (const [sans, reason] of [['999.1.1.1', /0 to 255/], ['https://x.local', /web address/], ['x.local:8443', /port/], ['10.0.0.1:443', /port/], ['[::1]:8443', /port/], ['IP:[2001:db8::1]:443', /port/], ['10.0.0.0/8', /range/], ['a b', /not a valid part/], ['fe80::1%eth0', /leave out %eth0/], ['IP:nas', /not an IPv4 address/]]) {
    for (const id of ['csr-generator', 'self-signed-certificate']) await assert.rejects(run(id, { ...form, sans }), reason);
  }
  await assert.rejects(run('csr-generator', { ...form, commonName: ' ', sans: '' }), /common name/);
  assert.equal(new X509Certificate((await run('self-signed-certificate', { ...form, commonName: '', sans: 'nas.lan\n10.0.0.1' })).text).subject, 'CN=nas.lan');
});

test('LK-479 names in UTF-8 and BMPString are decoded', async () => {
  assert.equal((await run('cert-inspector', { input: leaf })).stats.Subject, 'O=Müller GmbH, CN=site.test');
  assert.equal((await run('cert-expiry-report', { input: bmpNames })).table.rows[0][0], 'CN=東京.example, L=Łódź');
});

test('LK-640 the status compares both dates with the current time', async () => {
  const input = [makeCertificate('future', { from: 30, to: 400 }), makeCertificate('fine', { to: 90 }), makeCertificate('soon', { to: 0.4 }), makeCertificate('over', { to: -0.25 })].join('');
  const { table, stats } = await run('cert-expiry-report', { input });
  assert.deepEqual(table.rows.map(([name, , days, status]) => [name, days, status]), [['CN=over', -1, 'Expired'], ['CN=soon', 0, 'Expiring soon'], ['CN=fine', 89, 'Valid'], ['CN=future', 399, 'Not yet valid']]);
  assert.deepEqual(stats, { Certificates: 4, Expired: 1, 'Not yet valid': 1, 'Expiring within 30 days': 1 });
  assert.equal((await run('cert-inspector', { input: makeCertificate('over', { to: -0.25 }) })).stats['Days left'], -1);
});

// Published test values: github.com/trezor/python-mnemonic and github.com/bip32JP (passphrase TREZOR and the Japanese one).
const english = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const englishSeed = '2e8905819b8723fe2c1d161860e5ee1830318dbf49a83bd451cfb8440c28bd6fa457fe1296106559a3c80937a1c1069be3a3a5bd381ee6260e8d9739fce1f607';
test('LK-643 phrases may contain line breaks, tabs, repeated spaces and capitals', async () => {
  for (const input of [english, english.replaceAll(' ', '\n'), english.replace(' ', '  '), english.replace(' ', '\t'), ` ${english.toUpperCase()}\r\n`]) {
    assert.equal((await run('bip39-validator', { input })).stats.Words, 12);
    assert.equal((await run('bip39-seed', { input, passphrase: 'TREZOR' })).text, englishSeed);
    assert.equal((await run('mnemonic-backup-sheet', { input })).stats.Words, 12);
  }
});
test('LK-644 a wrong phrase stops with the reason, and phrases in other languages still work', async () => {
  for (const id of ['bip39-validator', 'bip39-seed', 'mnemonic-backup-sheet']) {
    await assert.rejects(run(id, { input: english.replace('sausage', 'sausgae') }), /"sausgae" \(word 6\)/);
    await assert.rejects(run(id, { input: english.replace('yellow', 'year') }), /checksum/);
    await assert.rejects(run(id, { input: 'legal winner' }), /It has 2 words/);
  }
  const { entropyToMnemonic } = await import('@scure/bip39');
  for (const [file, language] of [['french', 'French'], ['japanese', 'Japanese'], ['simplified-chinese', 'Chinese (simplified)']]) {
    const { wordlist } = await import(`@scure/bip39/wordlists/${file}.js`);
    assert.equal((await readRecoveryPhrase(entropyToMnemonic(new Uint8Array(16).fill(0x7f), wordlist))).language, language);
  }
  const { wordlist } = await import('@scure/bip39/wordlists/french.js');
  assert.equal((await run('mnemonic-backup-sheet', { input: entropyToMnemonic(new Uint8Array(16).fill(0x31), wordlist) })).files[0].name, 'mnemonic-backup.pdf');
});

test('LK-645 no tool starts with a filled password field that is used as a key', async () => {
  const { tools: developer } = await import('../../src/tools/developer.js');
  for (const fields of [tools['openpgp-tool'].fields, developer['hmac-signer'].fields]) assert.equal(fields.find((field) => field.type === 'password').value, '');
  for (const mode of ['Encrypt', 'Decrypt']) await assert.rejects(run('openpgp-tool', { mode, passphrase: '' }), /Enter (?:a|the) passphrase/);
  await assert.rejects(developer['hmac-signer'].run({ input: 'x', files: [], secret: '', algorithm: 'SHA-256', format: 'Hex' }), /Enter the shared secret/);
});
