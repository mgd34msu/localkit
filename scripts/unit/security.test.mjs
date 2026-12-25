// Security tools: private keys in Base64 however they are cut into lines, logins of curl, article threads in a PDF.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { tools } from '../../src/tools/security.js';
import { findSecrets } from '../../src/shared/secrets.js';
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
  for (const unit of [start, `${start}\n`, `x${start}\n`, `${start}a=b=\n`, 'LS0tLS1CRUdJT\n', 'curl " -u a:bcd ', ' "-u", "a:bcd",', '\\\n -u a:bcd']) {
    let few = 20000;
    while (time(unit.repeat(few / unit.length)) < 20) few *= 2;
    const short = Math.min(...Array.from({ length: 3 }, () => time(unit.repeat(few / unit.length)))), long = time(unit.repeat(few * 8 / unit.length));
    assert.ok(long < 24 * Math.max(short, 5), `${JSON.stringify(unit)}: ${long} ms, and ${short} ms for an eighth`);
  }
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
