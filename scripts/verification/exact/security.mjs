// Certificates, keys, ciphers and tokens, compared with openssl, node:crypto and published test values.
import assert from 'node:assert/strict';
import { createDecipheriv, createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { areas, atRunTime, insidePaper, json, near, sameBytes } from '../compare.mjs';
import { readEntries, samePixels } from '../images.mjs';

const sha256 = (value) => createHash('sha256').update(value).digest();
const day = 86400000;
const expiry = Date.parse('2027-01-01T00:00:00Z');
// Whole days that were left when the tool ran
const daysLeft = (shown, tools, check) =>
  atRunTime(tools, (time) => {
    const left = Math.floor((expiry - time) / day);
    assert.equal(shown, String(left), 'Days until 1 January 2027');
    return check?.(left);
  });
// The blocks of a picture that a viewer does not need to draw it
function notes(bytes) {
  const found = [];
  if (bytes[0] === 0xff) {
    for (let at = 2; bytes[at + 1] !== 0xda; at += 2 + bytes.readUInt16BE(at + 2)) if (bytes[at + 1] === 0xfe || bytes[at + 1] === 0xe1) found.push('Comment');
  } else if (bytes[0] === 0x89) {
    for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at)) {
      const kind = bytes.toString('latin1', at + 4, at + 8);
      if (['tEXt', 'zTXt', 'iTXt', 'tIME', 'eXIf'].includes(kind)) found.push(kind);
    }
  } else
    for (let at = 12; at < bytes.length; ) {
      const [kind, length] = [bytes.toString('latin1', at, at + 4), bytes.readUInt32LE(at + 4)];
      if (['XMP ', 'EXIF'].includes(kind)) found.push(kind);
      at += 8 + length + (length % 2);
    }
  return found;
}
const abandon = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const uniqueLines = (count, pattern) => (text) => {
  const lines = text.split('\n');
  assert.equal(new Set(lines).size, count);
  for (const line of lines) assert.match(line, pattern);
};
const openssl = async (tools, name, text, args) => tools.run('openssl', [...args, '-in', await tools.save(name, text)]).toString();
async function sameKey(tools, kind, text, privateKey) {
  const own = await openssl(tools, 'text.pem', text, [kind, '-noout', '-pubkey']);
  assert.equal(await wholeKey(tools, privateKey), own);
}
// The public key that belongs to a private one, whose numbers must all fit together
async function wholeKey({ save, run }, privateKey) {
  const path = await save('private.pem', privateKey);
  assert.match(run('openssl', ['pkey', '-in', path, '-check', '-noout']).toString(), /Key is valid/);
  return run('openssl', ['pkey', '-in', path, '-pubout']).toString();
}
const names = (text) => {
  assert.match(text, /Subject:.*CN ?= ?example\.local/);
  assert.match(text, /Subject:.*O ?= ?LocalKit Lab/);
  assert.match(text, /DNS:example\.local, IP Address:192\.168\.1\.20/);
  assert.match(text, /Public-Key: \(2048 bit\)/);
};
const personal = [
  ['Email', 'ada@example.local', '[EMAIL]'],
  ['Phone', '+1 312-555-0147', '[PHONE]'],
  ['Credit card', '4111 1111 1111 1111', '[CARD]'],
  ['SSN', '078-05-1120', '[SSN]'],
  ['IP address', '192.168.1.20', '[IP]'],
];
// The bytes of a share are its number x and one byte per secret byte, over the field with the polynomial x^8+x^4+x^3+x^2+1.
function combine(points) {
  const times = (a, b) => {
    let product = 0;
    for (; b; b >>= 1) {
      if (b & 1) product ^= a;
      a = (a << 1) ^ (a & 128 ? 0x11d : 0);
    }
    return product;
  };
  const inverse = (a) => Array.from({ length: 255 }, (_, i) => i + 1).find((b) => times(a, b) === 1);
  return Buffer.from(
    [...points[0].subarray(1)].map((_, at) =>
      points.reduce((sum, own, i) => {
        const factor = points.reduce((all, other, k) => (k === i ? all : times(all, times(other[0], inverse(own[0] ^ other[0])))), 1);
        return sum ^ times(own[at + 1], factor);
      }, 0),
    ),
  );
}

export const exact = {
  'gps-map-plot': [
    { stats: { Photos: '2', 'With GPS': '0' }, text: 'None of these photos carried GPS coordinates.', check: ({ table }) => assert.deepEqual(table, []) },
    {
      input: { files: ['north.jpg', 'chart.jpg', 'south.jpg'] },
      stats: { Photos: '3', 'With GPS': '2' },
      note: '2 photos show where they were taken. Remove Metadata deletes the position from JPEG, PNG and WebP files, so that you can share them without it.',
      check({ table, pictures }) {
        assert.deepEqual(table.map((row) => row.slice(0, 3)), [['north.jpg', '52.517000', '13.398000'], ['south.jpg', '-33.856800', '151.215300']]);
        // North is up, east is right.
        const dots = areas({ size: [720, 420], bytes: pictures[0].bytes }, '#d3f578', 30, 60);
        assert.equal(dots.length, 2);
        assert.ok(dots.some((dot) => dot.right < 100 && dot.bottom < 60) && dots.some((dot) => dot.left > 620 && dot.top > 360));
      },
    },
  ],
  'password-generator': [
    { stats: { Characters: '24' }, varies: ['text', 'Alphabet size'], text: uniqueLines(5, /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{24}$/) },
    {
      // All signs turn up in 6400 random ones.
      input: { length: 128, count: 50 },
      varies: ['text'],
      check({ stats, text }) {
        const used = new Set(text.replaceAll('\n', ''));
        assert.equal(stats['Alphabet size'], String(used.size));
        for (const sign of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789') assert.ok(used.has(sign), `${sign} is never used`);
      },
    },
  ],
  'totp-generator': {
    varies: ['Seconds remaining at generation'],
    check: ({ stats }) => assert.ok(Number(stats['Seconds remaining at generation']) >= 1 && Number(stats['Seconds remaining at generation']) <= 30),
  },
  'ssh-key-generator': {
    check({ text, files }) {
      const named = (pattern) => files.find((file) => pattern.test(file.name)).bytes.toString();
      const shared = named(/\.pub$/).trim();
      assert.equal(text.trim(), shared);
      const [head, ...body] = named(/^id_ed25519$/).trim().split('\n');
      assert.deepEqual([head, body.pop()], ['-----BEGIN OPENSSH PRIVATE KEY-----', '-----END OPENSSH PRIVATE KEY-----']);
      // The format of openssh-portable/PROTOCOL.key: names, options, public key, then the check number twice, the public
      // key, the seed with the public key again, the comment, and 1, 2, 3 … up to a multiple of 8 bytes
      let rest = Buffer.from(body.join(''), 'base64');
      const take = (length) => {
        const part = rest.subarray(0, length);
        rest = rest.subarray(length);
        return part;
      };
      const next = () => take(take(4).readUInt32BE());
      assert.equal(take(15).toString(), 'openssh-key-v1\0');
      assert.deepEqual([next(), next(), next()].map(String), ['none', 'none', '']);
      assert.equal(take(4).readUInt32BE(), 1);
      assert.equal(next().toString('base64'), shared.split(' ')[1]);
      const inside = take(4).readUInt32BE();
      assert.deepEqual([rest.length, inside % 8], [inside, 0]);
      assert.deepEqual(take(4), take(4));
      assert.equal(next().toString(), 'ssh-ed25519');
      const open = next();
      const secret = next();
      const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), secret.subarray(0, 32)]), format: 'der', type: 'pkcs8' });
      assert.deepEqual(createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32), open);
      assert.deepEqual(secret.subarray(32), open);
      assert.equal(next().toString(), shared.split(' ')[2] ?? '');
      assert.deepEqual([...rest], [...rest].map((_, i) => i + 1));
    },
  },
  'cert-inspector': {
    table: [['CN=fixture.example.test', '2027-01-01', '—']],
    stats: {
      Certificates: '1',
      Blocks: '1',
      Subject: 'CN=fixture.example.test',
      Issuer: 'CN=fixture.example.test',
      'Not before': /^2026-01-01/,
      'Not after': /^2027-01-01/,
      'Is CA': 'No',
      Key: 'RSA 1024 bit',
    },
    async check({ stats }, tools) {
      const { run, samplePath } = tools;
      await daysLeft(stats['Days left'], tools);
      for (const kind of ['1', '256']) {
        const wanted = run('openssl', ['x509', '-noout', '-fingerprint', '-sha' + kind, '-in', samplePath('sample.pem')]).toString();
        assert.equal(stats[`SHA-${kind} fingerprint`], wanted.trim().split('=')[1]);
      }
    },
  },
  'pem-der-converter': {
    stats: { Blocks: '1' },
    text: 'certificate.der',
    async check({ files }, { run, samplePath }) {
      assert.equal(files.length, 1);
      sameBytes(files[0].bytes, run('openssl', ['x509', '-outform', 'DER', '-in', samplePath('sample.pem')]));
    },
  },
  'cert-chain-sorter': {
    stats: { Certificates: '1' },
    async check({ table, text, files }, tools) {
      assert.deepEqual(table[0].slice(0, 4), ['1', 'CN=fixture.example.test', 'CN=fixture.example.test', '2027-01-01']);
      await daysLeft(table[0][4], tools);
      const body = (value) => value.toString().replace(/\s+/g, '');
      assert.equal(body(text), body(await tools.sample('sample.pem')));
      assert.equal(body(files[0].bytes), body(text));
    },
  },
  'pem-bundle-splitter': {
    stats: { Blocks: '1' },
    table: [['CERTIFICATE', 'certificate.pem']],
    async check({ files }, { sample }) {
      const entries = await readEntries(files[0].bytes);
      assert.deepEqual([...entries.keys()], ['certificate.pem']);
      assert.equal(entries.get('certificate.pem').toString().replace(/\s/g, ''), (await sample('sample.pem')).toString().replace(/\s/g, ''));
    },
  },
  'cert-expiry-report': {
    stats: { Certificates: '1' },
    async check({ stats, table: [[subject, expires, days, status]] }, tools) {
      assert.deepEqual([subject, expires.slice(0, 10)], ['CN=fixture.example.test', '2027-01-01']);
      await daysLeft(days, tools, (left) => {
        const wanted = left < 0 ? 'Expired' : left <= 30 ? 'Expiring soon' : 'Valid';
        assert.equal(status, wanted);
        const { Expired, 'Not yet valid': later, 'Expiring within 30 days': soon } = stats;
        assert.deepEqual([Expired, later, soon], [wanted === 'Expired', false, wanted === 'Expiring soon'].map((is) => String(Number(is))));
      });
    },
  },
  'csr-generator': {
    async check({ text, files }, tools) {
      const request = files.find((file) => file.name.includes('csr')).bytes;
      assert.equal(request.toString().trim(), text.trim());
      const described = await openssl(tools, 'request.pem', text, ['req', '-noout', '-text', '-verify']);
      names(described);
      await sameKey(tools, 'req', text, files.find((file) => file.name.includes('private')).bytes);
    },
  },
  'self-signed-certificate': {
    async check({ stats, text, files }, tools) {
      assert.equal(files.find((file) => file.name.startsWith('certificate')).bytes.toString().trim(), text.trim());
      const described = await openssl(tools, 'certificate.pem', text, ['x509', '-noout', '-text']);
      names(described);
      assert.match(described, /CA:FALSE/);
      const path = await tools.save('certificate.pem', text);
      assert.match(tools.run('openssl', ['verify', '-check_ss_sig', '-CAfile', path, path]).toString(), /: OK/);
      const [from, to] = [/Not Before: (.*)/, /Not After ?: (.*)/].map((pattern) => Date.parse(described.match(pattern)[1]));
      assert.ok(Math.abs((to - from) / day - 365) < 0.1);
      assert.equal(stats['Is CA'], 'No');
      assert.ok(Math.abs(Date.parse(stats['Not after']) - to) <= day);
      await sameKey(tools, 'x509', text, files.find((file) => file.name.includes('private')).bytes);
    },
  },
  'bip39-validator': [
    { stats: { Words: '12', 'Entropy bits': '128', Strength: '128-bit seed' }, text: 'Valid BIP39 mnemonic.' },
    // The last word does not fit the checksum.
    { input: { input: abandon.replace('about', 'abandon') }, error: /not a valid BIP39 phrase/ },
  ],
  'bip39-seed': {
    stats: { 'Seed bytes': '64' },
    files: { 'seed.hex.txt': /^5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc19a5ac40b389cd370d086206dec8aa6c43daea6690f20ad3d8d48b2d2ce9e38e4\s*$/ },
    text: '5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc19a5ac40b389cd370d086206dec8aa6c43daea6690f20ad3d8d48b2d2ce9e38e4',
  },
  'bip39-generator': {
    stats: { Words: '12', 'Entropy bits': '128' },
    check({ text, files }) {
      const bits = text.split(' ').map((word) => wordlist.indexOf(word).toString(2).padStart(11, '0')).join('');
      assert.equal(bits.length, 132);
      const entropy = Buffer.from(bits.slice(0, 128).match(/.{8}/g).map((byte) => Number.parseInt(byte, 2)));
      assert.equal(Number.parseInt(bits.slice(128), 2), sha256(entropy)[0] >> 4);
      assert.equal(files[0].bytes.toString().trim(), text);
    },
  },
  'mnemonic-backup-sheet': {
    stats: { Words: '12' },
    varies: ['place'],
    async check({ files }, { run, save }) {
      const path = await save('sheet.pdf', files[0].bytes);
      insidePaper(run, path);
      const text = run('pdftotext', ['-layout', path, '-']).toString();
      const words = [...text.matchAll(/(\d+)\. ([a-z]+)/g)].map((match) => match.slice(1));
      assert.deepEqual(words, abandon.split(' ').map((word, i) => [String(i + 1), word]));
    },
  },
  'openpgp-tool': {
    async check({ text, files }, { run, save, values, output }) {
      const home = `${output}/gnupg-${process.pid}`;
      const { mkdir, rm } = await import('node:fs/promises');
      await mkdir(home, { mode: 0o700, recursive: true });
      try {
        const args = ['--homedir', home, '--batch', '--pinentry-mode', 'loopback', '--passphrase', values.passphrase, '--decrypt'];
        assert.equal(run('gpg', [...args, await save('message.asc', text)]).toString(), 'Meet at the lab at noon.');
      } finally {
        await rm(home, { recursive: true, force: true });
      }
      assert.equal(files[0].bytes.toString().trim(), text.trim());
    },
  },
  'secret-scanner': [
    // leaked-key.zip: the key is in one of its two files.
    { stats: { 'Files scanned': '2', Findings: '1' }, table: [['AWS access key ID', 'settings.txt', 'AKIAIO…MPLE', 'Critical']] },
    {
      input: { files: undefined, mode: 'Text' },
      stats: { Findings: '2' },
      table: [
        ['Connection string password', 'input', 'postgres://app:…@', 'High'],
        ['AWS access key ID', 'input', 'AKIAIO…MPLE', 'Critical'],
      ],
      check({ text, files }) {
        for (const value of [text, files[0].bytes.toString()]) {
          assert.equal(value.trimEnd(), 'DATABASE_URL=[REDACTED Connection string password]db.local/app\naws_key = [REDACTED AWS access key ID]\nregular line');
        }
      },
    },
  ],
  'breach-corpus-checker': {
    stats: { Checked: '3', Found: '2' },
    check: ({ table }) =>
      assert.deepEqual(
        table.map(([entry, hash, result]) => [entry.slice(0, 8), hash.slice(0, 16), result]),
        [
          ['password', sha256('password').toString('hex').slice(0, 16), 'Found in corpus'],
          ['hunter2', sha256('hunter2').toString('hex').slice(0, 16), 'Not found'],
          ['5e884898', sha256('password').toString('hex').slice(0, 16), 'Found in corpus'],
        ],
      ),
  },
  'metadata-scrubber': {
    input: { files: ['alpha.txt', 'metadata.jpg', 'metadata.png', 'document.pdf', 'word.docx', 'spreadsheet.xlsx', 'sample.odt'] },
    stats: { Files: '7', Scrubbed: '6' },
    table: [
      ['alpha.txt', 'Passed through (no stripper for this type)', 'Everything'],
      ['metadata.jpg', 'Image metadata stripped', ''],
      ['metadata.png', 'Image metadata stripped', ''],
      ['document.pdf', 'Removed: document information; names of authors and reviewers', '1 attached file'],
      ['word.docx', 'Removed: names of authors and reviewers; file properties; custom properties', ''],
      ['spreadsheet.xlsx', 'Removed: file properties; names of authors and reviewers', ''],
      ['sample.odt', 'Removed: names of authors and reviewers; file properties', ''],
    ],
    async check({ files }, { sample, samplePath, save, run }) {
      const named = (name) => files.find((file) => file.name === name).bytes;
      sameBytes(named('alpha.txt'), await sample('alpha.txt'));
      for (const name of ['metadata.jpg', 'metadata.png']) {
        assert.ok((await sample(name)).includes('Synthetic private note'));
        assert.ok(!named(name).includes('Synthetic private note'));
        samePixels(named(name), await sample(name));
      }
      const facts = (path) => run('pdfinfo', [path]).toString().match(/^(Title|Author|Subject|Keywords|Creator|Producer): +\S.*$/gm) ?? [];
      const drawn = (path) => run('pdftoppm', ['-r', '48', path]);
      const path = await save('document.pdf', named('document.pdf'));
      assert.ok(facts(samplePath('document.pdf')).length > 1);
      assert.deepEqual(facts(path), []);
      assert.ok(!run('qpdf', ['--qdf', '--object-streams=disable', path, '-']).includes('Test fixture'), "The author's name is still in the file");
      sameBytes(drawn(path), drawn(samplePath('document.pdf')));
      for (const name of ['word.docx', 'spreadsheet.xlsx', 'sample.odt']) {
        const [before, after] = [await readEntries(await sample(name)), await readEntries(named(name))];
        const about = [...before.keys()].filter((entry) => /^(docProps\/(core|custom|app)|meta)\.xml$/.test(entry));
        assert.ok(about.length > 0, `${name} says nothing about its author`);
        for (const [entry, bytes] of before) {
          if (!about.includes(entry)) sameBytes(after.get(entry), bytes, `${entry} in ${name}`);
          else assert.doesNotMatch(String(after.get(entry) ?? ''), /<(?!\?)[^>]*>\s*[^<\s]/, `${entry} in ${name}`);
        }
      }
    },
  },
  'pii-scanner': {
    stats: { Matches: '5', 'Credit card': '1', Email: '1', SSN: '1', Phone: '1', 'IP address': '1' },
    check({ table, text }, { values: { input } }) {
      assert.deepEqual(table, personal.map(([kind, value, mark]) => [kind, mark, String(input.indexOf(value))]));
      assert.equal(text, personal.reduce((all, [, value, mark]) => all.replace(value, mark), input));
    },
  },
  'shamir-secret-sharing': {
    text(text) {
      const shares = text.split('\n').map((line) => {
        assert.match(line, /^[\w-]+\.[\w-]+$/);
        return line.split('.').map((part) => Buffer.from(part, 'base64url'));
      });
      const points = shares.map(([point]) => point);
      assert.deepEqual(points.map((point) => point[0]), [1, 2, 3, 4, 5], 'Numbers of the shares');
      // Behind the dot: how many shares are needed, four bytes that all shares of a secret have in common, and the first
      // four bytes of the SHA-256 sum of all other bytes. The secret ends with such a sum of itself, too.
      for (const [point, facts] of shares) {
        assert.deepEqual([facts.length, facts[0]], [9, 3], 'Shares that are needed');
        assert.ok(facts.subarray(1, 5).equals(shares[0][1].subarray(1, 5)), 'The shares name different secrets');
        assert.ok(facts.subarray(5).equals(sha256(Buffer.concat([facts.subarray(0, 5), point])).subarray(0, 4)), 'Check bytes');
      }
      const secret = Buffer.from('Correct horse battery staple');
      const whole = Buffer.concat([secret, sha256(secret).subarray(0, 4)]);
      for (const chosen of [[0, 1, 2], [4, 2, 0], [1, 3, 4]]) assert.ok(combine(chosen.map((i) => points[i])).equals(whole), `Shares ${chosen}`);
      assert.ok(!combine([points[0], points[1]]).equals(whole), 'Two shares are not enough');
    },
  },
  'password-strength': {
    // Two words with swapped characters are guessed far sooner than 18 random characters, which would have 118 bits.
    stats: { Verdict: 'Weak', 'Entropy bits': '43', Length: '18', 'Character pool': '95' },
    text(text) {
      const lines = text.split('\n').filter(Boolean);
      assert.equal(lines[0], 'Verdict: Weak (43 bits of estimated entropy)');
      assert.match(lines.slice(3).join('\n'), /word with swapped characters/);
      const time = /^Average crack time — (.*): about (\S+) (minutes|years)$/, hours = { minutes: 1 / 60, years: 24 * 365.25 };
      // Half of all guesses. The number of bits is shown without its decimals.
      for (const [line, way, guesses] of [
        [lines[1], 'online throttled (100 guesses/hour)', 100],
        [lines[2], 'offline farm (10 billion guesses/second)', 1e10 * 3600],
      ]) {
        const [, shown, amount, unit] = line.match(time);
        assert.equal(shown, way);
        near(Math.log2(Number(amount) * hours[unit] * guesses) + 1, 43, 0.5, 'Bits that belong to the time');
      }
    },
  },
  'caesar-cipher': { stats: { Mode: 'Encode', Shift: '13' }, text: 'Uryyb, Jbeyq!' },
  'atbash-cipher': { stats: { Characters: '10' }, text: 'Svool, Dliow!' },
  'vigenere-cipher': { stats: { Mode: 'Encode' }, text: 'Wicd qc kx rri nkvi' },
  'beaufort-cipher': { text: 'Yaur su kl fda jkno' },
  'affine-cipher': { stats: { Mode: 'Encode', a: '5', b: '8' }, text: 'Rclla, Oaplx!' },
  'playfair-cipher': { stats: { Mode: 'Encode', Pairs: '6' }, text: 'EBIMQMGHVRCZ' },
  'a1z26-codec': { stats: { Characters: '11' }, text: /^8[ -]5[ -]12[ -]12[ -]15[ ,/|]+23[ -]15[ -]18[ -]12[ -]4$/ },
  'rc4-cipher': { stats: { Mode: 'Encrypt', 'Ciphertext bytes': '14' }, text: 'ac42a67de1cff6c746ebdfbd8488' },
  'xor-cipher': { stats: { Mode: 'Encrypt', Bytes: '11', 'Key bytes': '3' }, text: '230015070a554b3d363944' },
  'legacy-hashes': { stats: { Algorithm: 'FNV-1a 32-bit', 'Input bytes': '8', Digest: 'f0d525ec' }, text: 'f0d525ec' },
  'aes-cipher': {
    stats: { Mode: 'Encrypt CBC', 'Key bits': '256' },
    check({ stats, text }, { values }) {
      assert.deepEqual(text.split('\n').slice(0, -1), ['Mode: AES-CBC encrypt', `IV (hex): ${stats['IV (hex)']}`, 'Key bits: 256', '']);
      const iv = Buffer.from(stats['IV (hex)'], 'hex');
      const decipher = createDecipheriv('aes-256-cbc', Buffer.from(values.key, 'hex'), iv);
      const data = Buffer.from(text.trim().split('\n').at(-1), 'base64');
      assert.equal(decipher.update(data, undefined, 'utf8') + decipher.final('utf8'), values.input);
    },
  },
  'exif-remover': {
    stats: { Images: '1' },
    async check({ stats, files }, { sample }) {
      const source = await sample('metadata.png');
      assert.equal(stats['Metadata blocks removed'], String(notes(source).length));
      assert.deepEqual(notes(files[0].bytes), []);
      samePixels(files[0].bytes, source);
    },
  },
  'remove-metadata': {
    stats: { Images: '3' },
    async check({ stats, files }, { sample }) {
      const sources = await Promise.all(['jpg', 'png', 'webp'].map((extension) => sample('metadata.' + extension)));
      assert.deepEqual(files.map((file) => file.name), ['metadata-clean.jpg', 'metadata-clean.png', 'metadata-clean.webp']);
      assert.equal(stats['Metadata blocks removed'], String(sources.flatMap(notes).length));
      // The notes were added to these two samples byte by byte.
      sameBytes(files[0].bytes, await sample('chart.jpg'));
      sameBytes(files[2].bytes, await sample('chart.webp'));
      assert.deepEqual(notes(files[1].bytes), []);
      samePixels(files[1].bytes, sources[1]);
    },
  },
  'jwt-inspect': {
    stats: { Expires: '2038-01-19T03:14:07.000Z' },
    text: json({ header: { alg: 'HS256', typ: 'JWT' }, payload: { sub: 'fixture', exp: 2147483647 } }),
  },
  'jwt-decoder': { stats: { Expires: new Date(2147483647000).toISOString() }, text: json({ header: { alg: 'HS256', typ: 'JWT' }, payload: { sub: 'fixture', exp: 2147483647 } }) },
  'file-hash': { stats: { Algorithm: 'SHA-256' } },
  'key-pair-generator': { check: ({ text, files }) => assert.equal(files.find((file) => /public/.test(file.name)).bytes.toString().trim(), text.trim()) },
  'rsa-key-generator': {
    async check({ text, files }, tools) {
      const named = (pattern) => files.find((file) => pattern.test(file.name)).bytes;
      assert.equal(named(/public/).toString().trim(), text.trim());
      assert.equal((await wholeKey(tools, named(/private/))).trim(), text.trim());
    },
  },
};
