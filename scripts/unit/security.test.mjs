// Security tools: private keys in Base64 however they are cut into lines, logins of curl, article threads in a PDF, pictures in
// documents, the IV in the text of AES Cipher, photos with damaged metadata, and the dates of photos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { readImageMetadata } from '../../src/image-metadata.js';
import { tools as files } from '../../src/tools/files.js';
import { tools } from '../../src/tools/security.js';
import { findSecrets } from '../../src/shared/secrets.js';
import { gpsExif, gpsJpeg, pixel as tinyJpeg, samples, unzip, zip } from '../verification/metadata-samples.mjs';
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
test('Secret Scanner hides a private key in Base64 with other signs between its lines', async () => {
  for (const length of [160, 700]) {
    const key = base64(pemOf('PRIVATE KEY', length));
    for (const width of [16, 20, 32, 53, 64, 76]) {
      const lines = cut(key, width);
      for (const [start, join, end] of [
        ['k = "', '"\n  + "', '";\nnext()'], ["$k = '", "' .\n  '", "';\nnext()"], ["$k = '", "'\n  . '", "';\nnext()"], ['k = "', '\\n" +\n  "', '";\nnext()'], ['k = "', '\\n"\n  "', '";\nnext()'], ['k = [\n  "', '\\n",\n  "', '"\n];'], ['k = "', '" & _\n  "', '"\nnext'],
        ['# ', '\n# ', '\n# more\nname: a'], ['  // ', '\n  // ', '\nname: a'], ['> ', '\n> ', '\n> Cheese\nword'], ['> > ', '\n> > ', '\nword'], ['', ' \n', '\nname: a'], ['k: |\n  ', '  \r\n  ', '\r\nname: a'],
        ['KEY=', ' ', '\nNAME=a'], ['echo ', ' ', ' | base64 -d'], ['', ' ', ' was the key'],
      ]) assert.equal(await redacted(start + lines.join(join) + end), `${start}<KEY>${end}`, `${length}, ${width}, ${JSON.stringify(join)}`);
    }
  }
  // + and / are letters of Base64 too. A line that begins with them keeps them.
  const text = '-----BEGIN PRIVATE KEY-----\n' + 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n'.repeat(20) + '-----END PRIVATE KEY-----\n', lines = cut(base64(text.replaceAll('ANBgkqhkiG', '>'.repeat(10)).replaceAll('BAQEFAAS', '?'.repeat(8))), 41);
  for (const sign of ['+', '/']) assert.ok(lines.some((line) => line.startsWith(sign)), sign);
  assert.equal(await redacted(`${lines.join('\n')}\nname: a`), '<KEY>\nname: a');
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
test('Secret Scanner finds a single login of a curl command in lists, JSON, over several lines and with quotation marks', async () => {
  for (const [input, clean] of [
    ['RUN ["curl","-u","bob:second22","https://x"]', 'RUN ["curl","-u","bob:#","https://x"]'],
    ['["curl",\r\n  "https://x/?a=1&b=2",\r\n  "-u",\r\n  "bob:second22"\r\n]', '["curl",\r\n  "https://x/?a=1&b=2",\r\n  "-u",\r\n  "bob:#"\r\n]'],
    ['{"scripts":{"ping":"curl -u \\"bob:second22\\" https://x"}}', '{"scripts":{"ping":"curl -u \\"bob:#\\" https://x"}}'],
    ['{"ping":"curl \\"https://x/?a=1&b=2\\" -u \\"bob:se\\\\\\"co nd\\" -H \\"a\\""}', '{"ping":"curl \\"https://x/?a=1&b=2\\" -u \\"bob:#\\" -H \\"a\\""}'],
    ['{"ping":"sh -c \\"curl -u bob:second22\\""}', '{"ping":"sh -c \\"curl -u bob:#\\""}'],
    ['curl -u \\\n  bob:second22 https://x', 'curl -u \\\n  bob:# https://x'], ['curl --user \\\r\n  "bob:second 22" x', 'curl --user \\\r\n  "bob:#" x'],
    ["curl -X POST -d '{\n  \"a\": 1\n}' -u bob:second22 https://x", "curl -X POST -d '{\n  \"a\": 1\n}' -u bob:# https://x"], ['curl -d "{\n \\"a\\": 1\n}" \\\n -u bob:second22 x', 'curl -d "{\n \\"a\\": 1\n}" \\\n -u bob:# x'],
    ['curl -u bob:"second 22" https://x', 'curl -u bob:"#" https://x'], ["curl -u bob:'second 22' https://x", "curl -u bob:'#' https://x"], ['{"p":"curl -u bob:\\"second 22\\" x"}', '{"p":"curl -u bob:\\"#\\" x"}'],
    ['curl -u bob:second\\ 22 \\\n x', 'curl -u bob:# \\\n x'], ['curl x -H "$(curl y \\\n -u bob:second22)" z', 'curl x -H "$(curl y \\\n -u bob:#" z'],
    // docker names a user and a group with -u, up to the name of the image. Behind it the options belong to curl.
    ['docker run --name curl-test --rm -it -u 1000:1000 curlimages/curl:8 -u bob:second22 https://x', 'docker run --name curl-test --rm -it -u 1000:1000 curlimages/curl:8 -u bob:# https://x'],
    ['docker exec -u 1000:1000 web curl -u bob:second22 x', 'docker exec -u 1000:1000 web curl -u bob:# x'], ['docker ps; curl -u bob:second22 x', 'docker ps; curl -u bob:# x'], ['docker run --entrypoint curl tools -u bob:second22 x', 'docker run --entrypoint curl tools -u bob:# x'],
  ]) assert.equal(await redacted(input), clean);
  for (const input of [
    'docker run --name curl-test \\\n  -u 1000:1000 \\\n  nginx', 'docker run --name curl-test -u 1000:1000 nginx', 'docker run --rm \\\n  -v "$PWD/curl:/work" \\\n  --user 1000:1000 \\\n  alpine', 'podman run -p80:80 --name=curl -u node:staff nginx',
    'docker compose -f curl.yml run --rm --user 1000:1000 web', '["docker","run","--name","curl-test","-u","1000:1000","nginx"]', "curl isn't here\nit's sort -u ada:geheim77", "curl -d '\nsort -u ada:geheim77\n' x", 'curl -u bob:"$PASS" x', 'curl -u "bob:" -H "a: b"',
  ]) assert.equal(await redacted(input), input);
  const [{ preview }] = findSecrets('{"ping":"curl -u \\"bob:second22\\" https://x"}');
  assert.equal(preview, 'curl -u \\"bob: …');
});
test('Secret Scanner tells the user of a docker command from the login of the curl in a container, whatever options stand in front', async () => {
  const words = 'curlimages/curl -u bob:second22 https://x', clean = words.replace('second22', '#');
  // Options without a value, also some that are not listed, directly in front of the image
  for (const start of ['podman run --tls-verify', 'podman run --rm --env-host', 'docker run --disable-content-trust', 'docker run --some-new-option', 'docker run -it --read-only', 'docker run --name x --some-new-option', 'docker run -itdp 80:80', 'docker run -x', 'docker run --some-new-option 5']) assert.equal(await redacted(`${start} ${words}`), `${start} ${clean}`, start);
  for (const [input, clean] of [
    ['podman exec -l curl -u bob:second22 x', 'podman exec -l curl -u bob:# x'], ['podman run --some-new-option curl-tools -u bob:second22 x', 'podman run --some-new-option curl-tools -u bob:# x'],
    ['docker run --health-cmd "curl -f -u bob:second22 http://localhost" nginx', 'docker run --health-cmd "curl -f -u bob:# http://localhost" nginx'], ["docker run --health-cmd='curl -u bob:second22 x' nginx", "docker run --health-cmd='curl -u bob:# x' nginx"],
    ['{"up":"docker run --health-cmd \\"curl -u bob:second22 x\\" nginx"}', '{"up":"docker run --health-cmd \\"curl -u bob:# x\\" nginx"}'],
  ]) assert.equal(await redacted(input), clean);
  for (const input of [
    'docker run -dp 8080:80 --name curl-test -u 1000:1000 nginx', 'docker run -itv /a:/b --name curl-test -u 1000:1000 nginx', 'docker run -itdp8080:80 --name curl-test -u node:staff nginx', 'docker run -h web -dw /srv --name curl-test -u 1000:1000 nginx',
    'docker run --mount type=bind,source=/a,target=/b --name curl-test -u node:staff nginx', 'docker run -e A="x \\"y\\" z" --name curl-test -u 1000:1000 nginx', 'docker run --name curl-test -u "$(id -u):$(id -g)" nginx', 'docker run -m -1 --name curl-test "-u" 1000:1000 nginx',
    'podman run --some-new-option 5 --name curl-test -u 1000:1000 nginx', 'podman run --some-new-option curl-test -u 1000:1000 nginx', '{"up":"[\\"docker\\",\\"run\\",\\"--name\\",\\"curl-test\\",\\"-u\\",\\"1000:1000\\"]"}',
  ]) assert.equal(await redacted(input), input);
});
test('Secret Scanner hides all of a curl password with a quotation mark behind a backslash', async () => {
  for (const [input, clean] of [
    ['curl -u bob:se\\"cond22 https://x', 'curl -u bob:# https://x'], ['curl -u bob:\\"cond22 x', 'curl -u bob:# x'], ['curl -u bob:second\\" x', 'curl -u bob:# x'], ["curl -u bob:it\\'s22 x", 'curl -u bob:# x'], ["sh -c 'curl -u bob:se\\\\\\\"cond22'", "sh -c 'curl -u bob:#'"],
    ['curl -H "a: \\"b\\"" -u bob:se\\"cond22 x', 'curl -H "a: \\"b\\"" -u bob:# x'],
    // In a text that began with \" the same mark ends it, and the password with it.
    ['{"p":"sh -c \\"curl -u bob:second22\\" && y"}', '{"p":"sh -c \\"curl -u bob:#\\" && y"}'], ['{"p":"sh -c \\"curl -u bob:se\\\\\\"cond\\""}', '{"p":"sh -c \\"curl -u bob:#\\""}'], ['"{\\"p\\":\\"sh -c \\\\\\"curl -u bob:second22\\\\\\"\\"}"', '"{\\"p\\":\\"sh -c \\\\\\"curl -u bob:#\\\\\\"\\"}"'],
    ['{"p":"curl -u \\"bob:\\",\\"x\\" y"}', '{"p":"curl -u \\"bob:\\",\\"x\\" y"}'],
  ]) assert.equal(await redacted(input), clean);
});
test('keys in Base64 and logins of curl are searched in even time', () => {
  const start = 'LS0tLS1CRUdJTiBQUklWQVRFIEtFWS0tLS0tCg==', time = (text) => { const before = processorTime(); findSecrets(text); return processorTime() - before; };
  for (const unit of [start, `${start}\n`, `x${start}\n`, `${start}a=b=\n`, 'LS0tLS1CRUdJT\n', 'LS0tQkVHSU4g', 'LS0tQkVHSU4gUFJJ\n', `${base64('-----BEGIN A-----\n-----END A-----\n' + 'some words '.repeat(30))}\n`, 'curl " -u a:bcd ', ' "-u", "a:bcd",', '\\\n -u a:bcd', `${start} `, `${start}\\n"\n + "`, `${start}\n# `, 'curl -u a:bcd ', "curl ' -u a:bcd ", '"curl",\n"-u",\n"a:bcd",\n', 'docker run -u a:bcd curl ', 'curl -u "a:\\x', 'curl -u a:b\\"cd ', 'docker run --name curl -e \\"a -u a:bcd ', 'docker run -e "a curl -u a:bcd ']) {
    let few = 20000;
    while (time(unit.repeat(few / unit.length)) < 20) few *= 2;
    const short = Math.min(...Array.from({ length: 3 }, () => time(unit.repeat(few / unit.length))));
    // Other programs can slow down a single run, so a long time is measured again. Longer texts also cost more memory: up to 14 times the time of an
    // eighth on a quiet computer, up to 30 times on a busy one. When the time grows with the square of the length, it is 64 times.
    const limit = 40 * Math.max(short, 5);
    let long = Infinity;
    for (let tries = 0; tries < 4 && long >= limit; tries++) long = Math.min(long, time(unit.repeat(few * 8 / unit.length)));
    assert.ok(long < limit, `${JSON.stringify(unit)}: ${long} ms, and ${short} ms for an eighth`);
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

  const thread = (document, bead) => document.context.register(document.context.obj({ F: bead, I: { Title: PDFString.of('Leading story'), Author: PDFString.of('Ada Lovelace') } }));
  const action = (page, context, entries) => page.node.set(PDFName.of('Annots'), context.obj([{ Subtype: 'Link', Rect: [0, 0, 9, 9], A: { S: 'Thread', ...entries } }]));
  for (const [name, change] of Object.entries({
    // Only the first part has to name its thread. The page shows the second or third one.
    'a part without a thread': (document, page, bead) => {
      const { context } = document, [second, third] = [context.register(context.obj({})), context.register(context.obj({}))];
      context.assign(bead, context.obj({ T: thread(document, bead), N: second }));
      context.assign(second, context.obj({ N: third }));
      context.assign(third, context.obj({ N: bead }));
      page.node.set(PDFName.of('B'), context.obj([second]));
    },
    'a link': (document, page, bead) => { const item = thread(document, bead); document.context.assign(bead, document.context.obj({ T: item, N: bead })); action(page, document.context, { D: item }); },
    'a link to a part': (document, page, bead) => { document.context.assign(bead, document.context.obj({ T: thread(document, bead), N: bead })); action(page, document.context, { D: 0, B: bead }); },
    'a link with the title': (document, page, bead) => { const item = thread(document, bead); document.context.assign(bead, document.context.obj({ T: item, N: bead })); document.catalog.set(PDFName.of('Threads'), document.context.obj([item])); action(page, document.context, { D: PDFString.of('Leading story') }); },
  })) {
    const [removed, left, , objects] = await scrub(change);
    assert.equal(removed, 'Removed: names of authors and reviewers; titles and authors of article threads', name);
    assert.equal(left, '', name);
    assert.doesNotMatch(objects, /Leading story|Lovelace/, name);
    if (name.startsWith('a link')) assert.match(objects, name.endsWith('part') ? /\/B \d+ 0 R/ : /\/D \d+ 0 R/, name);
  }
  // Parts that lead in a circle without a thread, and entries that are no parts
  assert.equal((await scrub((document, page, bead) => { document.context.assign(bead, document.context.obj({ N: bead })); page.node.set(PDFName.of('B'), document.context.obj([bead, 5, null])); action(page, document.context, { D: 3 }); }))[0], 'No metadata found');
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
    // What stands behind a complete IV does not matter, and it may stand on the next line.
    for (const left of [` ${iv},`, ` ${iv}.`, ` ${iv} (keep this)`, ` ${iv}<br>`, ` ${iv}\u200b`, ` ${iv}  Key bits: 128`, ` ${iv} added by Ada`, ` ${iv}…`, ` ${iv} 128 bits`, ` 0x${iv}`, ` **${iv}**`, ` ${iv.match(/../g).join(' ')}, in pairs`, ` ${iv.match(/../g).join(' ')} added`, `\n${iv}`, ` \r\n  ${iv} \r`,
      // Also directly behind it, on the next line and behind blank lines
      ` ${iv}Key bits: 128`, ` ${iv}_`, ` ${iv}and`, ` ${iv}added`, `\n${iv} (keep)`, `\n${iv} and ${iv}`, `\n\n${iv}`, `\r\n \r\n\r\n${iv} (keep)\r\n`, ` ${iv.match(/../g).join(' ')}Key bits: 128`]) assert.equal((await decrypt(mode, cut(left))).text, 'Meet me at the park', `${mode} ${left}`);
    // The next line is no IV, and neither is the encrypted text.
    for (const left of ['\nbad', '\nKey: ab', `\n${iv.slice(0, 20)} (keep)`]) await assert.rejects(decrypt(mode, cut(left)), /^Error: The IV in the text is not complete\./, `${mode} ${left}`);
    await assert.rejects(decrypt(mode, 'IV (hex):\n\nABCDEF0123456789ABCDEF0123456789'), /^Error: The IV in the text is not complete\./, mode);
    await assert.rejects(decrypt(mode, cut(` ${iv.slice(0, -2).match(/../g).join(' ')} added`)), /The IV in the text (?:is not|may not be) complete\./, mode);
    // An output that lost its line ends, and one without the encrypted text
    for (const lost of [text.replace(/\n+/g, ' '), text.replace(/\n+/g, '')]) for (const field of ['', iv]) assert.equal((await decrypt(mode, lost, field)).text, 'Meet me at the park', `${mode} ${lost}`);
    for (const input of [text.split('\n\n')[0], cut(`\n${iv}`).split('\n\n')[0], line, `${line} (keep)`]) for (const field of ['', iv]) await assert.rejects(decrypt(mode, input, field), /^Error: No encrypted text was found\./, `${mode} ${input}`);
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

  // Kodak and Toshiba write a block of their own that has a TIFF header behind a name of six bytes. Another name matters when
  // it is nearly that of EXIF data, or when the file has no EXIF block besides.
  const second = (name, marker) => Buffer.concat([Buffer.from([255, marker, 0, 34]), Buffer.from(name), Buffer.from('II*\0\x08\0\0\0'), Buffer.alloc(18)]), behind = at + photo.readUInt16BE(at - 2) - 2;
  const both = (block) => Buffer.concat([photo.subarray(0, behind), block, photo.subarray(behind)]), first = (block) => Buffer.concat([photo.subarray(0, 2), block, photo.subarray(2)]), only = (block) => Buffer.concat([tinyJpeg.subarray(0, 2), block, tinyJpeg.subarray(2)]);
  for (const [name, marker] of [['Meta\0\0', 0xe3], ['META\0\0', 0xe3], ['EPPIM\0', 0xe6]]) {
    for (const place of [both, first]) assert.equal(await note(place(second(name, marker))), '', name);
    assert.match(await note(only(second(name, marker))), none, name);
  }
  for (const place of [both, first]) assert.equal(await note(place(second('Maker\0', 0xe5))), '');
  assert.match(await note(only(second('Maker\0', 0xe5))), unread);
  assert.match(await note(only(second('Exif\0\0', 0xe2))), unread);
  for (const place of [both, first, only]) assert.match(await note(place(second('Ezif\0\0', 0xe1))), unread);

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

test('a photo whose EXIF block contradicts itself does not pass for one without a position', async () => {
  const read = async (bytes) => readImageMetadata(new Blob([bytes])), note = async (bytes) => (await read(bytes)).note || '';
  const none = /^No EXIF, GPS, XMP or IPTC data was found/, unread = /could not be read, so it may contain more/, exif = gpsExif(59.9139, 10.7522);
  const jpeg = (data, behind = []) => { const size = Buffer.alloc(2); size.writeUInt16BE(data.length + 8); return Buffer.concat([tinyJpeg.subarray(0, 2), Buffer.from([255, 0xe1]), size, Buffer.from('Exif\0\0'), data, Buffer.from(behind), tinyJpeg.subarray(2)]); };
  const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(type, 4, 'latin1'); return Buffer.concat([head, data, Buffer.alloc(4)]); };
  const png = (data, type = 'eXIf') => Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])), chunk(type, data), chunk('IDAT', Buffer.alloc(30)), chunk('IEND', Buffer.alloc(0))]);
  const part = (type, data) => { const head = Buffer.alloc(8); head.write(type, 0, 'latin1'); head.writeUInt32LE(data.length, 4); return Buffer.concat([head, data, Buffer.alloc(data.length & 1)]); };
  const webp = (data, type = 'EXIF') => part('RIFF', Buffer.concat([Buffer.from('WEBP'), part('VP8 ', Buffer.alloc(30)), part(type, data)]));
  const changed = (change) => { const copy = Buffer.from(exif); return change(copy) || copy; };
  const damaged = {
    'first directory behind the end': changed((data) => { data.writeUInt32BE(900, 4); }), 'first directory empty': changed((data) => { data[9] = 0; }),
    'position behind the end': changed((data) => { data.writeUInt32BE(5000, 18); }), 'position empty': changed((data) => { data.fill(0, 24); }), 'too few entries': changed((data) => { data[27] = 2; }),
    'values behind the end': changed((data) => { data.writeUInt32BE(5000, 48); }), 'numbers gone': changed((data) => { data.fill(0, 80); }), 'cut in the values': changed((data) => data.subarray(0, 120)), 'latitude of 200': changed((data) => { data.writeUInt32BE(200, 80); }),
  };
  for (const [kind, make] of Object.entries({ jpeg, png, webp })) {
    const { metadata, note: about } = await read(make(exif));
    assert.deepEqual([metadata.latitude, metadata.longitude, about], [59.9139, 10.7522, undefined], kind);
    for (const [name, data] of Object.entries(damaged)) assert.match(await note(make(data)), unread, `${kind}: ${name}`);
  }
  for (const bytes of [png(exif, 'eXIg'), webp(exif, 'EXIG')]) assert.match(await note(bytes), unread);
  const photo = jpeg(exif), at = photo.indexOf('Exif');
  for (let less = 1; less < 10; less++) { const short = Buffer.from(photo); short.writeUInt16BE(photo.readUInt16BE(at - 2) - less, at - 2); assert.match(await note(short), unread, `length ${less} too small`); }
  assert.match(await note(jpeg(exif, [1, 2, 3])), unread);
  assert.match(await note(Buffer.concat([photo.subarray(0, at), Buffer.from('Ezif'), photo.subarray(at + 4)])), unread);

  // No damage: filling behind the block, a camera that does not know where it is, only the version of the position, and a preview that was cut off
  assert.equal(await note(jpeg(exif, [0, 0, 0])), '');
  assert.equal(await note(jpeg(changed((data) => { data.fill(0, 36, 40); data.fill(0, 60, 64); data.fill(0, 80); }))), '');
  const version = Buffer.from('4d4d002a00000008000188250004000000010000001a00000000000100000001000000040203000000000000', 'hex');
  assert.equal(await note(jpeg(version)), '');
  assert.equal(await note(jpeg(changed((data) => { data.writeUInt32BE(5000, 22); }))), '');
  assert.match(await note(tinyJpeg), none);
});

test('the date of a photo is given as it stands in the file, whatever the time zone of the computer', async () => {
  const photo = (date, model = 'TestCam\0') => {
    const data = Buffer.alloc(74), text = Buffer.from(`${date}\0`.padEnd(20, '\0'));
    data.write('MM\0*\0\0\0\x08\0\x03', 0, 'latin1');
    for (const [i, [tag, type, count, value]] of [[0x0110, 2, 8, 50], [0x0132, 2, 20, 54], [0x8769, 4, 1, 0]].entries()) { data.writeUInt16BE(tag, 10 + i * 12); data.writeUInt16BE(type, 12 + i * 12); data.writeUInt32BE(count, 14 + i * 12); data.writeUInt32BE(value, 18 + i * 12); }
    // The EXIF directory with DateTimeOriginal stands behind the texts.
    const camera = Buffer.alloc(18), all = Buffer.concat([data.subarray(0, 50), Buffer.from(model), text, camera]);
    all.writeUInt32BE(58, 30); all.writeUInt32BE(78, 42);
    all.writeUInt16BE(1, 78); all.writeUInt16BE(0x9003, 80); all.writeUInt16BE(2, 82); all.writeUInt32BE(20, 84); all.writeUInt32BE(58, 88);
    const size = Buffer.alloc(2);
    size.writeUInt16BE(all.length + 8);
    return new Blob([tinyJpeg.subarray(0, 2), Buffer.from([255, 0xe1]), size, 'Exif\0\0', all, tinyJpeg.subarray(2)]);
  };
  const zone = process.env.TZ;
  try {
    for (const name of ['America/Chicago', 'UTC', 'Asia/Tokyo']) {
      process.env.TZ = name;
      const dates = async (date) => {
        const { metadata, note } = await readImageMetadata(photo(date));
        assert.equal(note, undefined);
        assert.equal(metadata.Model, 'TestCam');
        // Blanks are no entry at all, so that no name stands there without a value.
        assert.ok(Object.values(metadata).every((value) => value !== undefined), date);
        return [metadata.ModifyDate, metadata.DateTimeOriginal];
      };
      // In Chicago the clock goes from 2:00 to 3:00 in this night.
      for (const [stated, shown] of [['2024:03:10 02:30:00', '2024-03-10 02:30:00'], ['2024-03-10 02:30:00', '2024-03-10 02:30:00'], ['0000:00:00 00:00:00', undefined], [' '.repeat(19), undefined], ['    :  :     :  :  ', undefined], ['', undefined], ['2024:00:00 00:00:00', '2024-00-00 00:00:00'], ['spring 2024', 'spring 2024']]) assert.deepEqual(await dates(stated), [shown, shown], `${name}, ${stated}`);
      // EXIF Date Renamer writes the time of the camera into the name. A date that does not exist is none.
      const named = async (date) => { const { table, files: [first] } = await files['exif-date-renamer'].run({ files: [new File([await photo(date).arrayBuffer()], 'a.jpg')], template: '{date}_{name}', fallback: 'Keep original name' }, { progress() {} }); return table ? table.rows[0].at(-1) : first.name; };
      for (const [stated, shown] of [['2024:03:10 02:30:00', '20240310_023000_a.jpg'], ['2024:07:14 18:22:05', '20240714_182205_a.jpg'], ['2024:07:14', '20240714_000000_a.jpg'], ['0000:00:00 00:00:00', 'a.jpg'], [' '.repeat(19), 'a.jpg'], ['2024:00:00 00:00:00', 'a.jpg'], ['spring 2024', 'a.jpg']]) assert.equal(await named(stated), shown, `${name}, ${stated}`);
    }
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});
