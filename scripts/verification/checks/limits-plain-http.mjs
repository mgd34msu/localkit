// Keys, signatures and encryption on a page without Web Crypto, compared with OpenSSL through node:crypto
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, generateKeyPairSync, scryptSync, sign, X509Certificate } from 'node:crypto';
import { add, create, open, PASSWORD, says, seal } from './limits-vault.mjs';

const plain = (tool, name, run, options = {}) => ({
  tool, name, ...options,
  async run(context) {
    const session = await context.open({ plainHttp: true });
    await run(session, context);
  },
});
const textOf = (file) => Buffer.from(file.bytes).toString();
const SECRET = 'long passphrase';

export const checks = [
  plain('rsa-key-generator', 'RSA keys over plain HTTP are ready in seconds, and OpenSSL reads them', async (session) => {
    for (const bits of [2048, 4096]) {
      const { error, files } = await session.runTool('rsa-key-generator', { algorithm: `RSA ${bits}` }, { timeout: 60000 });
      assert.equal(error, undefined);
      const [open, secret] = [/public/, /private/].map((name) => textOf(files.find((file) => name.test(file.name))));
      for (const text of [open, secret]) assert.doesNotMatch(text, /\r/);
      const key = createPrivateKey(secret);
      assert.deepEqual(key.asymmetricKeyDetails, { modulusLength: bits, publicExponent: 65537n });
      assert.equal(createPublicKey(key).export({ format: 'pem', type: 'spki' }), createPublicKey(open).export({ format: 'pem', type: 'spki' }));
    }
  }, { timeout: 120000 }),
  plain('self-signed-certificate', 'a certificate made over plain HTTP belongs to its key, and its lines end as those of OpenSSL do', async (session) => {
    const { error, files } = await session.runTool('self-signed-certificate', { bits: '2048' }, { timeout: 60000 });
    assert.equal(error, undefined);
    const [certificate, secret] = [/BEGIN CERTIFICATE/, /PRIVATE KEY/].map((words) => files.map(textOf).find((text) => words.test(text)));
    for (const text of [certificate, secret]) assert.match(text, /^-----BEGIN [A-Z ]+-----\n[\w+/=\n]+\n-----END [A-Z ]+-----\n$/);
    const read = new X509Certificate(certificate);
    assert.ok(read.checkPrivateKey(createPrivateKey(secret)) && read.verify(read.publicKey));
  }, { timeout: 90000 }),
  // The format: "LocalKit", 1, 16 bytes of salt, 12 bytes for the start, and what AES-256-GCM makes
  plain('encrypt-text', 'text that is encrypted over plain HTTP opens elsewhere, and the other way round', async (session) => {
    const encrypted = await session.runTool('encrypt-text', { input: 'Grüße', secret: SECRET }, { timeout: 60000 });
    assert.equal(encrypted.error, undefined);
    const bytes = Buffer.from(encrypted.text, 'base64'), head = bytes.length - 'Grüße'.length - 2 - 16 - 28;
    const keyFrom = (salt) => scryptSync(SECRET, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 1 << 28 });
    const [salt, iv, data] = [bytes.subarray(head, head + 16), bytes.subarray(head + 16, head + 28), bytes.subarray(head + 28)];
    const cipher = createDecipheriv('aes-256-gcm', keyFrom(salt), iv);
    cipher.setAAD(bytes.subarray(0, head));
    cipher.setAuthTag(data.subarray(-16));
    assert.equal(Buffer.concat([cipher.update(data.subarray(0, -16)), cipher.final()]).toString(), 'Grüße');
    const [otherSalt, otherIv] = [Buffer.alloc(16, 7), Buffer.alloc(12, 9)], other = createCipheriv('aes-256-gcm', keyFrom(otherSalt), otherIv);
    other.setAAD(bytes.subarray(0, head));
    const input = Buffer.concat([bytes.subarray(0, head), otherSalt, otherIv, other.update('from elsewhere'), other.final(), other.getAuthTag()]).toString('base64');
    assert.equal((await session.runTool('decrypt-text', { input, secret: SECRET }, { timeout: 60000 })).text, 'from elsewhere');
    assert.match((await session.runTool('decrypt-text', { input, secret: 'another' }, { timeout: 60000 })).error, /^The passphrase is incorrect/);
  }, { timeout: 200000 }),
  plain('vault-suite', 'an RSA key in the vault signs and checks over plain HTTP as OpenSSL does', async (session) => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const der = (key, type) => key.export({ format: 'der', type }).toString('base64');
    const key = { id: 'r', name: 'Old key', type: 'RSA-2048', publicKey: der(publicKey, 'spki'), privateKey: der(privateKey, 'pkcs8'), createdAt: '2026-01-01T00:00:00.000Z' };
    const first = await session.context.newPage();
    await first.goto(`${session.origin}/#/`);
    await first.evaluate((blob) => localStorage.setItem('localkit:vault-suite-blob', JSON.stringify(blob)), seal(JSON.stringify({ label: '', entries: [], files: [], keys: [key] })));
    const page = await open(session, 'vault-suite');
    await page.fill('[data-master]', PASSWORD);
    await page.click('[data-unlock]');
    await says(page, 'Vault unlocked');
    await page.fill('[data-sign-message]', 'hello ä');
    await page.click('[data-sign]');
    await says(page, 'Signed with Old key (RSA-2048).');
    const signature = await page.inputValue('[data-sign-out]');
    assert.equal(signature, sign('sha256', Buffer.from('hello ä'), privateKey).toString('base64'));
    const answer = async (message) => {
      await page.fill('[data-verify-message]', message);
      await page.fill('[data-verify-sig]', signature);
      await page.click('[data-verify]');
      await page.waitForFunction(() => /^Signature/.test(document.querySelector('[data-verify-out]').textContent));
      return page.textContent('[data-verify-out]');
    };
    assert.equal(await answer('hello ä'), 'Signature VALID for Old key.');
    assert.equal(await answer('hello a'), 'Signature does not match any key in this vault.');
  }, { timeout: 120000 }),
  plain('vault-suite', 'the page answers while the key of a vault is calculated over plain HTTP', async (session) => {
    const page = await create(session);
    await add(page, 'Bank');
    await page.click('[data-lock]');
    await page.fill('[data-master]', PASSWORD);
    // The longest time between two turns of the page
    await page.evaluate(() => {
      const channel = new MessageChannel();
      let last = performance.now();
      window.longest = 0;
      channel.port1.onmessage = () => { window.longest = Math.max(window.longest, performance.now() - last); last = performance.now(); channel.port2.postMessage(0); };
      channel.port2.postMessage(0);
    });
    await page.click('[data-unlock]');
    await says(page, 'Vault unlocked');
    const longest = await page.evaluate(() => window.longest);
    assert.ok(longest < 1500, `The page did not answer for ${Math.round(longest)} ms.`);
  }, { timeout: 120000 }),
];
