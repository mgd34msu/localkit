// Security tools: private keys in Base64 however they are cut into lines, logins of curl, article threads in a PDF, pictures in
// documents, the IV in the text of AES Cipher, and photos with damaged metadata.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { readImageMetadata } from '../../src/image-metadata.js';
import { tools } from '../../src/tools/security.js';
import { findSecrets } from '../../src/shared/secrets.js';
import { gpsJpeg, pixel as tinyJpeg, samples, unzip, zip } from '../verification/metadata-samples.mjs';
import { processorTime } from './processor-time.mjs';

const run = (id, values) => tools[id].run({ files: [], ...values }, { progress() {} });
const redacted = async (input) => (await run('secret-scanner', { mode: 'Text', input })).text.replaceAll('[REDACTED Private key]', '<KEY>').replaceAll('[REDACTED Password assignment]', '#');
const base64 = (text) => Buffer.from(text).toString('base64'), cut = (text, size) => text.match(new RegExp(`[^]{1,${size}}`, 'g'));
// No real key, only its form: lines of 64 characters
const pemOf = (kind, length = 700) => `-----BEGIN ${kind}-----\n${cut('MIIEvQIBADANBgkqhkiG9w0BAQEFAASC'.repeat(40).slice(0, length), 64).join('\n')}\n-----END ${kind}-----\n`;

test('Secret Scanner hides a private key in Base64 whatever the length of its lines, and nothing behind it', async () => {
  for (const kind of ['PRIVATE KEY', 'EC PRIVATE KEY', 'ENCRYPTED PRIVATE KEY']) for (const length of [160, 161, 162, 700]) {
    const key = base64(pemOf(kind, length));
    for (const width of [16, 20, 30, 32, 40, 53, 54, 64, 70, 76, 120]) {
      const lines = cut(key, width), name = `${kind}, ${length}, ${width}`;
      assert.equal(await redacted(`k: |\n  ${lines.join('\n  ')}\nname: a`), 'k: |\n  <KEY>\nname: a', name);
      assert.equal(await redacted(`${lines.join('\r\n')}\r\nCheese\r\nword`), '<KEY>\r\nCheese\r\nword', name);
      assert.equal(await redacted(`KEY="${lines.join('\n')}"\nDEBUG=\n`), 'KEY="<KEY>"\nDEBUG=\n', name);
      assert.equal(await redacted(`echo ${lines.join('\\\n')} | base64 -d`), 'echo <KEY> | base64 -d', name);
      assert.equal(await redacted(`{"k":"${lines.join('\\n')}","n":"a"}`), '{"k":"<KEY>","n":"a"}', name);
      assert.equal(await redacted(`k = '${lines.join("' +\n  '")}';\nnext()`), "k = '<KEY>';\nnext()", name);
    }
  }
});
test('Secret Scanner hides a private key that was turned into Base64 in parts', async () => {
  const pem = pemOf('PRIVATE KEY');
  // The last line of the key data has every length.
  for (let length = 640; length < 704; length++) {
    const lines = pemOf('PRIVATE KEY', length).trimEnd().split('\n').map((line) => base64(line + '\n'));
    assert.ok(lines.filter((line) => line.endsWith('=')).length > 5);
    for (const join of ['', '\n    ']) assert.equal(await redacted(`k: ${lines.join(join)}\nname: a`), 'k: <KEY>\nname: a', `${length} ${JSON.stringify(join)}`);
    assert.equal(await redacted(`k:\n${lines.join('\n')}\nname: a`), 'k:\n<KEY>\nname: a', String(length));
  }
  for (let size = 10; size < 130; size++) assert.equal(await redacted(`k: ${cut(pem, size).map(base64).join('')}\nname: a`), 'k: <KEY>\nname: a', String(size));
});
test('a certificate in Base64 is no private key, and a key without its end stops where its lines stop', async () => {
  for (const width of [30, 64]) {
    const certificate = `ca: |\n  ${cut(base64(pemOf('CERTIFICATE')), width).join('\n  ')}\nname: a`;
    assert.equal(await redacted(certificate), certificate);
    const lines = cut(base64(pemOf('PRIVATE KEY')), width).slice(0, 5);
    assert.equal(await redacted(`k: |\n  ${lines.join('\n  ')}\nname\nother`), 'k: |\n  <KEY>\nname\nother');
  }
  const both = `${cut(base64(pemOf('PRIVATE KEY')), 30).join('\n')}\n`;
  assert.equal(await redacted(both + both), '<KEY>\n<KEY>\n');
});
test('Secret Scanner hides a private key behind other blocks and text in the same Base64 text', async () => {
  const key = pemOf('PRIVATE KEY'), other = pemOf('EC PRIVATE KEY', 160), certificate = pemOf('CERTIFICATE').replace(/\n[^-]+/g, (data) => data.replace(/\w/g, 'Q')), parameters = '-----BEGIN EC PARAMETERS-----\nBggqhkjOPQMBBw==\n-----END EC PARAMETERS-----\n';
  const bag = 'Bag Attributes\n    friendlyName: Müller\nsubject=CN = test\n', secret = /MIIEvQ|DANBgk|qhkiG9|w0BAQE|FAASC/;
  for (const [name, text] of Object.entries({
    'certificate and key': certificate + key, 'three certificates and key': certificate.repeat(3) + key, 'parameters and key': parameters + other, 'key and certificate': key + certificate, 'two keys': key + other, 'keys around a certificate': other + certificate + key,
    'attributes': `${bag}${certificate}${bag}Key Attributes: <No Attributes>\n${key}`, 'one character in front': 'x' + key, 'two characters in front': 'xx' + key, 'line ends of Windows': (certificate + key).replaceAll('\n', '\r\n'), 'other parameters': `-----BEGIN X9.42 DH PARAMETERS-----\nBggq\n-----END X9.42 DH PARAMETERS-----\n${key}`,
  })) for (const width of [16, 32, 40, 60, 64, 70, 76, 1e6]) {
    const lines = cut(base64(text), width);
    for (const [start, join, end] of [['k: |\n  ', '\n  ', '\nname: a'], ['', '\n', '\nCheese\nword'], ['k:\r\n    ', '\r\n    ', '\r\nname: a'], ['{"k":"', '\\n', '","n":"a"}'], ["k = '", "' +\n  '", "';\nnext()"]]) {
      const clean = await redacted(start + lines.join(join) + end), left = clean.slice(start.length, -end.length).split('<KEY>').map((part) => part.replace(/\\n|[^A-Za-z\d+/]/g, ''));
      assert.ok(clean.startsWith(start) && clean.endsWith(end) && left.length > 1, `${name}, ${width}: ${clean}`);
      for (const part of left) for (let at = 0; at < 4; at++) assert.doesNotMatch(Buffer.from(part.slice(at), 'base64').toString('latin1'), secret, `${name}, ${width}`);
    }
  }
  const lines = cut(base64(certificate + certificate + bag), 64).join('\n');
  assert.equal(await redacted(`${lines}\nPRIVATE KEY`), `${lines}\nPRIVATE KEY`);
});
test('Secret Scanner finds the logins of a curl command however it is written', async () => {
  for (const [input, clean] of [
    ['curl -x http://p \\\n  --proxy-user ada:geheim77 \\\n  --user bob:second22 \\\n  https://x', 'curl -x http://p \\\n  --proxy-user ada:# \\\n  --user bob:# \\\n  https://x'],
    ['curl -U ada:geheim77 \\\r\n-u bob:second22 https://x', 'curl -U ada:# \\\r\n-u bob:# https://x'],
    ['curl "https://x/?a=1&b=2" -U ada:geheim77 -u bob:second22', 'curl "https://x/?a=1&b=2" -U ada:# -u bob:#'],
    [`curl -H 'Cookie: a;b|c' -H "${'x'.repeat(400)}" -u bob:second22 x`, `curl -H 'Cookie: a;b|c' -H "${'x'.repeat(400)}" -u bob:# x`],
    ['curl -sSu bob:second22 https://x', 'curl -sSu bob:# https://x'],
    ['curl -U "ada:a b\\"c" -u \'bob:my "pass" word\' x', 'curl -U "ada:#" -u \'bob:#\' x'],
    ['["curl", "-U", "ada:geheim77", "-u", "bob:second22"]', '["curl", "-U", "ada:#", "-u", "bob:#"]'],
    ['sh -c "curl -U ada:geheim77 -u bob:second22 x"', 'sh -c "curl -U ada:# -u bob:# x"'],
    ['curl -H "cut off -U ada:geheim77 -u bob:second22', 'curl -H "cut off -U ada:# -u bob:#'],
  ]) assert.equal(await redacted(input), clean);
  for (const input of ['curl https://x\nsort -u ada:geheim77', 'curl https://x | sort -u ada:geheim77', 'curl -u "$NAME:$PASSWORD" https://x', 'curl --user-agent ada:geheim77 x', 'curl -xu ada:geheim77 x']) assert.equal(await redacted(input), input);
});
test('keys in Base64 and logins of curl are searched in even time', () => {
  const start = 'LS0tLS1CRUdJTiBQUklWQVRFIEtFWS0tLS0tCg==', time = (text) => { const before = processorTime(); findSecrets(text); return processorTime() - before; };
  for (const unit of [start, `${start}\n`, `x${start}\n`, `${start}a=b=\n`, 'LS0tLS1CRUdJT\n', 'LS0tQkVHSU4g', 'LS0tQkVHSU4gUFJJ\n', `${base64('-----BEGIN A-----\n-----END A-----\n' + 'some words '.repeat(30))}\n`, 'curl " -u a:bcd ', ' "-u", "a:bcd",', '\\\n -u a:bcd']) {
    let few = 20000;
    while (time(unit.repeat(few / unit.length)) < 20) few *= 2;
    const short = Math.min(...Array.from({ length: 3 }, () => time(unit.repeat(few / unit.length)))), long = time(unit.repeat(few * 8 / unit.length));
    assert.ok(long < 24 * Math.max(short, 5), `${JSON.stringify(unit)}: ${long} ms, and ${short} ms for an eighth`);
  }
  // Spaces between a quotation mark and the end of the line: 7,600 ms when each number of them was tried.
  assert.ok(time(`${start.slice(0, -4)}"${' '.repeat(100000)}x`) < 1000);
});

test('Metadata Scrubber finds article threads that only the pages refer to, and XMP data of a thread', async () => {
  const scrub = async (change) => {
    const document = await PDFDocument.create(), { context } = document, page = document.addPage([200, 200]);
    delete context.trailerInfo.Info;
    const bead = context.register(context.obj({}));
    change(document, page, bead);
    const { table: { rows: [row] }, files: [{ blob }] } = await run('metadata-scrubber', { files: [new File([await document.save({ useObjectStreams: false })], 'a.pdf')] });
    return [...row.slice(1), Buffer.from(await blob.arrayBuffer()).toString('latin1'), String([...(await PDFDocument.load(await blob.arrayBuffer())).context.enumerateIndirectObjects()].map(([, object]) => object))];
  };
  const link = (thread, page, bead, { context }) => { context.assign(bead, context.obj({ T: thread, N: bead, V: bead, P: page.ref, R: [0, 0, 9, 9] })); page.node.set(PDFName.of('B'), context.obj([bead])); };
  const [removed, left, clean, objects] = await scrub((document, page, bead) => {
    link(document.context.register(document.context.obj({ F: bead, I: { Title: PDFString.of('Leading story'), Author: PDFString.of('Ada Lovelace') } })), page, bead, document);
    page.node.set(PDFName.of('Tag'), PDFString.of('by Ada Lovelace'));
  });
  assert.equal(removed, 'Removed: names of authors and reviewers; titles and authors of article threads');
  assert.match(left, /“Ada Lovelace” in a bookmark, form field or other entry/);
  assert.doesNotMatch(objects, /Leading story|Author/);
  assert.equal((await PDFDocument.load(Buffer.from(clean, 'latin1'))).getPage(0).node.lookup(PDFName.of('B')).size(), 1);
  const [xmp, , without, others] = await scrub((document, page, bead) => link(document.context.register(document.context.obj({ F: bead, Metadata: document.context.register(document.context.stream('<x>Ada Lovelace</x>')) })), page, bead, document));
  assert.equal(xmp, 'Removed: XMP metadata');
  assert.doesNotMatch(without + others, /Lovelace|Metadata/);
});

test('Metadata Scrubber reads SVG pictures with many open comments, tags and quotes in even time', async () => {
  const parts = await unzip(await samples['letter.docx']());
  const time = async (text) => { const file = new File([await zip({ ...parts, 'word/media/a.svg': text })], 'a.docx'), before = processorTime(); await run('metadata-scrubber', { files: [file] }); return processorTime() - before; };
  for (const unit of ['<!--', '<![CDATA[', '<!--<![CDATA[', '--><!--', '<a ', '<a "', '<a b="c" d', `<a${' '.repeat(50)}`]) {
    let few = 64 * 1024;
    while (await time(unit.repeat(few / unit.length)) < 20 && few < 128 * 1024) few *= 2;
    const short = Math.min(await time(unit.repeat(few / unit.length)), await time(unit.repeat(few / unit.length))), long = await time(unit.repeat(few * 8 / unit.length));
    assert.ok(long < 24 * Math.max(short, 10), `${JSON.stringify(unit)}: ${long} ms, and ${short} ms for an eighth`);
  }
});

test('AES Cipher names the IV in the text when its line was cut, whatever is left of it', async () => {
  const key = '00112233445566778899aabbccddeeff', decrypt = (mode, input, iv = '') => run('aes-cipher', { mode: `Decrypt ${mode}`, key, iv, input });
  for (const mode of ['GCM', 'CBC', 'CTR']) {
    const { text } = await run('aes-cipher', { mode: `Encrypt ${mode}`, key, iv: '', input: 'Meet me at the park' }), [line, iv] = text.match(/IV \(hex\): (.*)/);
    const cut = (left) => text.replace(line, () => `IV (hex):${left}`);
    assert.equal((await decrypt(mode, text)).text, 'Meet me at the park');
    assert.equal((await decrypt(mode, cut(` ${iv.match(/../g).join(':')}  \r`))).text, 'Meet me at the park');
    for (const left of ['', ' ', ' \r', ' 123', ' zz', ` ${iv.slice(0, -1)}`, ` ${iv.slice(0, 8)}…`]) await assert.rejects(decrypt(mode, cut(left)), /^Error: The IV in the text is not complete\. Copy the line/, `${mode} ${left}`);
    for (const size of [4, 16, 22]) await assert.rejects(decrypt(mode, cut(` ${iv.slice(0, size)}`)), /The IV in the text (?:is not|may not be) complete\. Copy the line/, `${mode} ${size}`);
    // The field counts more than the text.
    assert.equal((await decrypt(mode, cut(' 123'), iv)).text, 'Meet me at the park');
  }
  // A short IV is allowed for GCM, and a wrong key is no reason to doubt an IV of the usual length. The key has 24 bytes, because
  // Web Crypto in Node 22 takes no IV under 12 bytes. Browsers do.
  const long = { key: key + key.slice(16) }, short = await run('aes-cipher', { ...long, mode: 'Encrypt GCM', iv: '0011223344556677', input: 'short' });
  assert.equal((await run('aes-cipher', { ...long, mode: 'Decrypt GCM', iv: '', input: short.text })).text, 'short');
  await assert.rejects(run('aes-cipher', { mode: 'Decrypt GCM', key: key.replace('00', '01'), iv: '', input: `IV (hex): ${'00'.repeat(12)}\n\n${'A'.repeat(40)}` }), { message: 'Wrong key or IV, or the data was changed.' });
});

test('a photo with a damaged beginning, block or end does not pass for one without metadata', async () => {
  const note = async (bytes) => (await readImageMetadata(new Blob([bytes]))).note || '', set = (bytes, at, values) => { const copy = Buffer.from(bytes); copy.set(values, at); return copy; };
  const none = /^No EXIF, GPS, XMP or IPTC data was found/, unread = /could not be read, so it may contain more/;
  const photo = gpsJpeg(59.9139, 10.7522), at = photo.indexOf('Exif'), block = (...bytes) => Buffer.concat([tinyJpeg.subarray(0, 2), Buffer.from([255, 0xe1, 0, bytes.length + 2, ...bytes]), tinyJpeg.subarray(2)]);
  assert.equal(await note(photo), '');
  assert.match(await note(tinyJpeg), none);
  for (const [name, bytes] of Object.entries({
    'nothing but zeros': Buffer.concat([Buffer.from([255, 0xd8, 255, 0xe1]), Buffer.alloc(40)]),
    'name of the block gone': set(photo, at, [0, 0, 0, 0]), 'name of the block damaged': set(photo, at + 5, [255]), 'start of the block gone': set(photo, at - 4, [0]),
    'length 0': set(photo, at - 2, [0, 0]), 'length too long': set(photo, at - 2, [255, 255]), 'cut in the block': photo.subarray(0, at + 30), 'cut in front of the block': photo.subarray(0, at - 1), 'only the start': photo.subarray(0, 2),
  })) assert.match(await note(bytes), unread, name);
  // Blocks of other programs, filling between two blocks, and a file that is cut in the picture.
  for (const [name, bytes] of Object.entries({
    'block of another program': block(...Buffer.from('FLIR\0\x01\x02\x03')), 'zeros between two blocks': Buffer.concat([tinyJpeg.subarray(0, 2), Buffer.alloc(40), tinyJpeg.subarray(2)]),
    'filling in front of a block': Buffer.concat([tinyJpeg.subarray(0, 2), Buffer.from([255, 255, 255]), tinyJpeg.subarray(2)]), 'no end': tinyJpeg.subarray(0, -2),
  })) assert.match(await note(bytes), none, name);
  assert.equal(await note(Buffer.concat([photo.subarray(0, at - 4), Buffer.from([0, 1, 2]), photo.subarray(at - 4)])), '');

  const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(type, 4, 'latin1'); return Buffer.concat([head, data, Buffer.alloc(4)]); };
  const png = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])), chunk('IDAT', Buffer.alloc(30)), chunk('IEND', Buffer.alloc(0))]);
  assert.match(await note(png), none);
  assert.match(await note(Buffer.concat([png, Buffer.from('behind the picture')])), none);
  for (const bytes of [png.subarray(0, 50), png.subarray(0, -12), set(png, 33, [127]), set(png, 37, [0, 0, 0, 0])]) assert.match(await note(bytes), unread);
  const part = (type, data) => { const head = Buffer.alloc(8); head.write(type, 0, 'latin1'); head.writeUInt32LE(data.length, 4); return Buffer.concat([head, data, Buffer.alloc(data.length & 1)]); };
  const body = Buffer.concat([Buffer.from('WEBP'), part('VP8 ', Buffer.alloc(31))]), webp = part('RIFF', body);
  assert.match(await note(webp), none);
  for (const bytes of [webp.subarray(0, 30), set(webp, 17, [1]), set(webp, 12, [0]), set(webp, 5, [1])]) assert.match(await note(bytes), unread);
});
