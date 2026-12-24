// Certificates, recovery phrases, OpenPGP and file checksums.
import assert from 'node:assert/strict';
import { X509Certificate, createHash, createHmac, createPrivateKey } from 'node:crypto';
import forge from 'node-forge';
import { bmpNames, bytesOfPem, ed25519, issuer, leaf, leafFingerprint, makeCertificate, pkcs12, root } from '../certificates.mjs';

const upload = (name, contents) => ({ name, mimeType: '', buffer: Buffer.from(contents) });
const file = (result, name) => result.files.find((entry) => entry.name === name)?.bytes;
const phrase = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const bundle = (names) => [makeCertificate('site.test', { issuer: 'Issuer' }), makeCertificate('Issuer', { issuer: 'Root', ca: true }), makeCertificate('Root', { ca: true })].filter((_, i) => names.includes(i)).join('');

// Starts a 4096-bit key and records the longest time in which the page could not react.
async function startLargeKey(session, tool) {
  const page = await session.openTool(tool);
  await page.locator('[name="bits"]').selectOption('4096');
  await page.evaluate(() => {
    let last = performance.now();
    window.longest = 0;
    setInterval(() => { const now = performance.now(); window.longest = Math.max(window.longest, now - last); last = now; }, 20);
  });
  await page.locator('#run').click();
  return page;
}
const stall = (page) => page.evaluate(() => Math.round(window.longest));

export const checks = [
  {
    tool: 'cert-inspector',
    name: 'LK-130 an opened file is used, whatever its name, and never the text box',
    async run({ open }) {
      const session = await open();
      for (const [name, contents] of [['server.der', bytesOfPem(leaf)], ['server.cer', bytesOfPem(leaf)], ['fullchain', leaf]]) {
        const result = await session.runTool('cert-inspector', { files: upload(name, contents) });
        assert.equal(result.stats?.['SHA-256 fingerprint'], leafFingerprint, name);
        assert.equal(result.stats.Certificates, '1');
      }
    },
  },
  {
    tool: 'cert-inspector',
    name: 'LK-130 a .p12 file gives an error in every certificate tool',
    async run({ open }) {
      const session = await open();
      for (const id of ['cert-inspector', 'cert-chain-sorter', 'cert-expiry-report', 'pem-bundle-splitter', 'pem-der-converter']) {
        assert.match((await session.runTool(id, { files: upload('bundle.p12', pkcs12) })).error || '', /bundle\.p12 is a PKCS#12 file/, id);
      }
    },
  },
  {
    tool: 'pem-der-converter',
    name: 'LK-130 converts the opened file in both directions',
    async run({ open }) {
      const session = await open();
      for (const name of ['server.der', 'server.cer']) {
        for (const mode of ['PEM to DER', 'DER to PEM']) {
          const result = await session.runTool('pem-der-converter', { mode, files: upload(name, bytesOfPem(leaf)) });
          assert.equal(new X509Certificate(file(result, 'certificate.pem') || result.error || 'nothing').fingerprint256, leafFingerprint);
        }
      }
      const der = await session.runTool('pem-der-converter', { files: upload('server.pem', leaf) });
      assert.deepEqual(file(der, 'certificate.der'), bytesOfPem(leaf));
    },
  },
  {
    tool: 'pem-der-converter',
    name: 'LK-130 keeps the typed label for other DER files, and needs some bytes',
    async run({ open }) {
      const session = await open(), mode = 'DER to PEM', label = 'EC PARAMETERS';
      const result = await session.runTool('pem-der-converter', { mode, label, files: upload('ecparam.der', Buffer.from('06082a8648ce3d030107', 'hex')) });
      assert.equal(file(result, 'ec-parameters.pem')?.toString() || result.error, '-----BEGIN EC PARAMETERS-----\nBggqhkjOPQMBBw==\n-----END EC PARAMETERS-----\n');
      const trailing = await session.runTool('pem-der-converter', { mode, label: 'CERTIFICATE', files: upload('trail.der', Buffer.concat([bytesOfPem(leaf), Buffer.from('\n')])) });
      assert.equal(file(trailing, 'certificate.pem')?.toString() || trailing.error, leaf);
      const empty = await session.runTool('pem-der-converter', { mode, input: ' \n' });
      assert.match(empty.error || '', /Enter the DER bytes as hexadecimal digits/);
      assert.equal(empty.files.length, 0);
    },
  },
  {
    tool: 'cert-inspector',
    name: 'LK-130 the text box shows the opened file, and typing afterwards replaces it',
    async run({ open }) {
      const session = await open(), page = await session.openTool('cert-inspector'), box = page.locator('[name="input"]');
      const sample = await box.inputValue();
      await page.locator('[name="files"]').setInputFiles(upload('server.der', bytesOfPem(leaf)));
      await page.waitForFunction(() => document.querySelector('[name="input"]').value === '');
      assert.match(await box.getAttribute('placeholder'), /Using server\.der/);
      await page.locator('#run').click();
      await page.waitForSelector('#result .stats');
      assert.match(await page.locator('#result').textContent(), /site\.test/);
      await box.fill(ed25519);
      await page.locator('#run').click();
      await page.waitForFunction(() => document.querySelector('#result .stats')?.textContent.includes('ed.test'));
      assert.doesNotMatch(await page.locator('#result').textContent(), /site\.test/);
      await page.locator('[name="files"]').setInputFiles(upload('chain.pem', leaf + issuer));
      await page.waitForFunction((text) => document.querySelector('[name="input"]').value === text, leaf + issuer);
      await page.locator('[data-remove-file]').click();
      assert.notEqual(await box.inputValue(), sample);
      assert.equal(await box.inputValue(), ed25519);
    },
  },
  {
    tool: 'cert-chain-sorter',
    name: 'LK-131 LK-479 certificates with elliptic-curve keys and accented names appear in all three reports',
    async run({ open }) {
      const session = await open(), name = 'O=Müller GmbH, CN=site.test';
      const inspected = await session.runTool('cert-inspector', { input: leaf });
      assert.deepEqual([inspected.stats.Subject, inspected.stats.Key, inspected.stats['SHA-256 fingerprint']], [name, 'EC P-256', leafFingerprint]);
      const report = await session.runTool('cert-expiry-report', { input: leaf + issuer + root });
      assert.deepEqual(report.table.map((row) => row[0]).sort(), ['CN=Test Issuer', 'CN=Test Root', name]);
      const sorted = await session.runTool('cert-chain-sorter', { input: root + issuer + leaf });
      assert.equal(file(sorted, 'chain.pem').toString(), leaf + issuer + root);
      assert.equal((await session.runTool('cert-inspector', { input: bmpNames })).stats.Subject, 'CN=東京.example, L=Łódź');
    },
  },
  {
    tool: 'cert-inspector',
    name: 'LK-479 an RSA certificate with an organization in UTF-8 shows its name',
    async run({ open }) {
      const session = await open(), keys = forge.pki.rsa.generateKeyPair(2048), cert = forge.pki.createCertificate(), name = [{ name: 'organizationName', value: 'Müller GmbH', valueTagClass: forge.asn1.Type.UTF8 }];
      Object.assign(cert, { publicKey: keys.publicKey, serialNumber: '01' });
      cert.setSubject(name);
      cert.setIssuer(name);
      cert.sign(keys.privateKey, forge.md.sha256.create());
      const result = await session.runTool('cert-inspector', { input: forge.pki.certificateToPem(cert) });
      assert.deepEqual([result.stats.Subject, result.stats.Issuer], ['O=Müller GmbH', 'O=Müller GmbH']);
    },
  },
  {
    tool: 'cert-chain-sorter',
    name: 'LK-226 the site certificate comes first, then its issuers up to the root',
    async run({ open }) {
      const session = await open();
      const all = await session.runTool('cert-chain-sorter', { input: bundle([0, 1, 2]) });
      assert.deepEqual(all.table.map((row) => row[1]), ['CN=site.test', 'CN=Issuer', 'CN=Root']);
      assert.equal(new X509Certificate(file(all, 'chain.pem')).subject, 'CN=site.test');
      const two = await session.runTool('cert-chain-sorter', { input: bundle([0, 1]) });
      assert.deepEqual(two.table.map((row) => row[1]), ['CN=site.test', 'CN=Issuer']);
    },
  },
  {
    tool: 'self-signed-certificate',
    name: 'LK-227 serial numbers are positive',
    async run({ open }) {
      const session = await open();
      for (let i = 0; i < 10; i++) {
        const result = await session.runTool('self-signed-certificate');
        assert.match(new X509Certificate(result.text).serialNumber, /^[4-7][\dA-F]{15}$/);
      }
    },
  },
  {
    tool: 'self-signed-certificate',
    name: 'LK-228 a CA certificate has no list of purposes and marks its limits as critical',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('self-signed-certificate', { isCa: true, commonName: 'Lab CA', sans: '' });
      const cert = forge.pki.certificateFromPem(result.text), extension = (name) => cert.getExtension(name);
      assert.equal(extension('extKeyUsage'), null);
      assert.equal(extension('basicConstraints').critical, true);
      assert.equal(extension('basicConstraints').cA, true);
      assert.deepEqual([extension('keyUsage').critical, extension('keyUsage').keyCertSign, extension('keyUsage').cRLSign], [true, true, true]);
    },
  },
  ...['csr-generator', 'self-signed-certificate'].map((tool) => ({
    tool,
    name: 'LK-480 LK-642 names and addresses are written correctly or rejected',
    async run({ open }) {
      const session = await open(), certificate = tool !== 'csr-generator';
      const result = await session.runTool(tool, { commonName: '東京.local', organization: 'Müller GmbH', sans: '2001:db8::1\nmünchen.local\n10.0.0.1' });
      const parsed = certificate ? forge.pki.certificateFromPem(result.text) : forge.pki.certificationRequestFromPem(result.text);
      const names = parsed.subject.attributes.map((entry) => [entry.valueTagClass, entry.valueTagClass === forge.asn1.Type.UTF8 ? forge.util.decodeUtf8(entry.value) : entry.value]);
      assert.deepEqual(names, [[forge.asn1.Type.UTF8, '東京.local'], [forge.asn1.Type.UTF8, 'Müller GmbH']]);
      const alternatives = (certificate ? parsed : { getExtension: (name) => parsed.getAttribute({ name: 'extensionRequest' }).extensions.find((entry) => entry.name === name) }).getExtension('subjectAltName').altNames;
      assert.deepEqual(alternatives.map((entry) => entry.ip || entry.value), ['2001:db8::1', 'xn--mnchen-3ya.local', '10.0.0.1']);
      for (const [sans, reason] of [['999.1.1.1', /0 to 255/], ['https://x.local', /web address/], ['x.local:8443', /port/], ['[::1]:8443', /port/]]) assert.match((await session.runTool(tool, { sans })).error || '', reason);
      const empty = await session.runTool(tool, { sans: '' });
      assert.ok(!forge.asn1.toDer(forge.pki[certificate ? 'certificateToAsn1' : 'certificationRequestToAsn1'](forge.pki[certificate ? 'certificateFromPem' : 'certificationRequestFromPem'](empty.text))).getBytes().includes('\x06\x03\x55\x1d\x11'), 'an empty list of alternative names was written');
    },
  })),
  {
    tool: 'cert-expiry-report',
    name: 'LK-640 expired and future certificates get the right status',
    async run({ open }) {
      const session = await open();
      const input = makeCertificate('over', { to: -0.25 }) + makeCertificate('future', { from: 30, to: 400 }) + makeCertificate('soon', { to: 5.4 }) + makeCertificate('fine');
      const result = await session.runTool('cert-expiry-report', { input });
      assert.deepEqual(result.table.map((row) => [row[0], row[2], row[3]]), [['CN=over', '-1', 'Expired'], ['CN=soon', '5', 'Expiring soon'], ['CN=fine', '364', 'Valid'], ['CN=future', '399', 'Not yet valid']]);
      assert.equal(result.stats.Expired, '1');
    },
  },
  ...['csr-generator', 'self-signed-certificate'].flatMap((tool) => [
    {
      tool,
      name: 'LK-641 the page keeps reacting while a 4096-bit key is made',
      alone: true,
      async run({ open }) {
        const page = await startLargeKey(await open(), tool);
        await page.waitForSelector('#result .download-link');
        const longest = await stall(page);
        assert.ok(longest < 2000, `the page did not react for ${longest} ms`);
      },
    },
    {
      tool,
      name: 'LK-641 over plain HTTP a worker makes the key, and leaving the page ends it',
      alone: true,
      async run({ open }) {
        const session = await open({ plainHttp: true });
        const small = await session.runTool(tool);
        const own = createPrivateKey(file(small, 'private-key.pem')), signed = small.files[0].bytes.toString();
        if (tool === 'csr-generator') assert.ok(forge.pki.certificationRequestFromPem(signed).verify());
        else assert.ok(new X509Certificate(signed).checkPrivateKey(own));
        const [worker, page] = await Promise.all([session.page.waitForEvent('worker', { timeout: 10000 }), startLargeKey(session, tool)]);
        const ended = new Promise((resolve) => worker.once('close', resolve));
        await page.waitForTimeout(1000);
        const longest = await stall(page);
        assert.ok(longest < 2000, `the page did not react for ${longest} ms`);
        await page.evaluate(() => { location.hash = '#/tool/word-counter'; });
        await ended;
      },
    },
  ]),
  {
    tool: 'bip39-seed',
    name: 'LK-643 phrases with line breaks, tabs and repeated spaces are accepted',
    async run({ open }) {
      const session = await open();
      for (const input of [phrase.replaceAll(' ', '\n'), phrase.replace(' ', '  '), phrase.replace(' ', '\t')]) {
        assert.equal((await session.runTool('bip39-validator', { input })).text, 'Valid BIP39 mnemonic.');
        const seed = await session.runTool('bip39-seed', { input, passphrase: 'TREZOR' });
        assert.match(seed.text || seed.error, /^2e8905819b8723fe2c1d161860e5ee1830318dbf49a83bd4/);
      }
    },
  },
  ...['bip39-seed', 'mnemonic-backup-sheet'].map((tool) => ({
    tool,
    name: 'LK-644 a misspelled phrase or a wrong checksum word stops with the reason',
    async run({ open }) {
      const session = await open();
      assert.match((await session.runTool(tool, { input: phrase.replace('sausage', 'sausgae') })).error || '', /"sausgae" \(word 6\)/);
      assert.match((await session.runTool(tool, { input: phrase.replace('yellow', 'year') })).error || '', /checksum/);
      const right = await session.runTool(tool, { input: phrase });
      assert.equal(right.error, undefined);
      assert.equal(right.files.length, 1);
    },
  })),
  {
    tool: 'openpgp-tool',
    name: 'LK-645 the passphrase starts empty, is required, and opens the message again',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('openpgp-tool');
      assert.equal(await page.locator('[name="passphrase"]').inputValue(), '');
      assert.match((await session.runTool('openpgp-tool', { input: 'private note' })).error || '', /Enter a passphrase/);
      const locked = await session.runTool('openpgp-tool', { input: 'private note', passphrase: 'my own words' });
      assert.match((await session.runTool('openpgp-tool', { mode: 'Decrypt', input: locked.text })).error || '', /Enter the passphrase/);
      assert.equal((await session.runTool('openpgp-tool', { mode: 'Decrypt', input: locked.text, passphrase: 'my own words' })).text, 'private note');
    },
  },
  {
    tool: 'hmac-signer',
    name: 'LK-645 the secret starts empty and is required',
    async run({ open }) {
      const session = await open();
      assert.match((await session.runTool('hmac-signer', { input: 'message' })).error || '', /Enter the shared secret/);
      assert.equal((await session.runTool('hmac-signer', { input: 'message', secret: 'my own key' })).text, createHmac('sha256', 'my own key').update('message').digest('hex'));
    },
  },
  {
    tool: 'file-hash',
    name: 'LK-925 works in browsers that cannot loop over a file stream',
    async run({ open }) {
      const session = await open({ init: () => { delete ReadableStream.prototype[Symbol.asyncIterator]; delete ReadableStream.prototype.values; } });
      const contents = Buffer.alloc(3_000_000, 'LocalKit ');
      const result = await session.runTool('file-hash', { files: upload('big.bin', contents) });
      assert.equal(result.text || result.error, createHash('sha256').update(contents).digest('hex'));
    },
  },
];
