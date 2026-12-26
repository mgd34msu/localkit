// Text with zero bytes, checksum lists with little left in place, settings beside secrets, ssh_config, SPF records, speaker
// layouts, icons in subtitles, pages of a TIFF, margins of a receipt and the stack of the script engine.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { decodeText, encodingNote, windows1252Byte } from '../../src/shared/decode.js';
import { compareContent, contentOnPlain } from '../../src/shared/likeness.js';
import { audioArgs, stereoFilter } from '../../src/shared/media.js';
import { pictureNote, tiffPixels } from '../../src/shared/pictures.js';
import { editScript, typedCode } from '../../src/shared/script-guard.js';
import { resolveSshConfig } from '../../src/shared/ssh.js';
import { convertSubtitles } from '../../src/shared/subtitle-files.js';
import { tools as fileTools } from '../../src/tools/files.js';
import { tools as homelab } from '../../src/tools/homelab.js';

const latin = (text) => Uint8Array.from([...text], windows1252Byte), hex = (text) => new Uint8Array(Buffer.from(text, 'hex'));
const wide = (text) => { const little = Buffer.from(text, 'utf16le'); return [new Uint8Array(little), new Uint8Array(Buffer.from(little).swap16())]; };

test('plain words with zero bytes between them stay plain text', () => {
  for (const text of ['foo\0bar\0', 'k=v\0x=y\0', 'a\0b\0cd', 'v1\0\0', 'a\0b\0c\n', 'PATH=/bin\0HOME=/root\0', 'a.txt\0b.txt\0', 'user\0pass', '\0\0lh', 'A\0b\0a\t']) {
    const { encoding, text: read, certain } = decodeText(latin(text));
    assert.deepEqual([encoding, read, certain], ['utf-8', text, true]);
  }
  // Old encodings with short cells: a line of Chinese in Big5, Korean in EUC-KR and French
  for (const text of ['é\r\n\0', 'café\t\0', 'über\0Größe\0', 'é=\n\0']) assert.deepEqual([decodeText(latin(text)).encoding, decodeText(latin(text)).text], ['windows-1252', text]);
  for (const bytes of ['a9 6d a6 57 00 a9 6d a6 57 00 32 00 37 00 35 00', 'c1 a1 bc f6 00 c0 cc b8 a7 00 c0 cc b8 a7 00 30 00 30 00 31 00 30 00 30 00']) assert.match(decodeText(hex(bytes.replaceAll(' ', ''))).encoding, /^windows-1252$/, bytes);
});
test('a reading as UTF-16 that could also be plain text is marked as likely', () => {
  // These bytes are valid in both ways: two letters and digits in UTF-16, or a word and digits between zero bytes.
  for (const [bytes, text] of [['c1a1bcf600300031', '송볶01'], ['f9ed003000300031', '吝001'.replace('吝', '\uf9ed')]]) {
    const read = decodeText(hex(bytes));
    if (read.encoding === 'windows-1252') continue;
    assert.deepEqual([read.text, read.certain], [text, false], bytes);
    assert.match(encodingNote(read), /read as UTF-16 BE\. If the text makes no sense, the order is the other one, or it is plain text with zero bytes\./);
  }
  assert.deepEqual([decodeText(latin('0\0')).text, decodeText(latin('0\0')).certain], ['0', false]);
  for (const text of ['Name;Preis\nPrénom;€ 10\n', 'さくら　さく', 'Привет мир', '안녕하세요 세계', 'नमस्ते दुनिया', '제목 001\n', 'Hello', 'これは\nそれは']) {
    for (const bytes of wide(text)) assert.deepEqual([decodeText(bytes).text, decodeText(bytes).certain], [text, true], text);
  }
});

const sha = (value) => createHash('sha256').update(value).digest('hex');
const inFolder = (path, value) => Object.defineProperty(new File([value], path.split('/').at(-1)), 'webkitRelativePath', { value: path });
const verify = (list, files) => fileTools['checksum-manifest'].run({ mode: 'Verify manifest', files, manifest: list.map(([path, value]) => `${sha(value)}  ${path}\n`).join('') }, {});
test('a file with the same name in another folder is not taken for a missing one', async () => {
  const alone = await verify([['a/c/index.js', 'x']], [inFolder('repo/index.js', 'other'), inFolder('repo/LICENSE', 'l')]);
  assert.deepEqual(alone.table.rows.map((row) => [row[0], row[2]]), [['a/c/index.js', 'Missing']]);
  assert.match(alone.note, /a\/c\/index\.js is not at its place\. .*index\.js has the same name but other contents\./);
  // In its place it is that file, and with the right contents it is found wherever it lies.
  assert.equal((await verify([['a/index.js', 'x']], [inFolder('repo/a/index.js', 'other'), inFolder('repo/b', 'b')])).table.rows[0][2], 'MISMATCH');
  assert.equal((await verify([['a/c/index.js', 'x']], [inFolder('repo/index.js', 'x'), inFolder('repo/LICENSE', 'l')])).table.rows[0][2], 'OK');
});
test('in a copy with another name every damaged file is a mismatch, also when none is right', async () => {
  const names = Array.from({ length: 20 }, (_, i) => `src/file${i}.txt`), states = ({ table }) => table.rows.map((row) => row[2]);
  for (const [front, root] of [['release/v1/', 'v1-copy/'], ['./out/dist/', 'dist-2/'], ['release/v1/', 'v1/']]) {
    const list = names.map((name, i) => [front + name, `line ${i}\n`]), copy = (end) => names.map((name, i) => inFolder(root + name, `line ${i}${end(i)}`));
    assert.deepEqual(states(await verify(list, copy(() => '\r\n'))), names.map(() => 'MISMATCH'), front + root);
    assert.deepEqual(states(await verify(list, copy((i) => (i ? '\n' : 'x')))), names.map((_, i) => (i ? 'OK' : 'MISMATCH')), front + root);
  }
  assert.deepEqual(states(await verify([['release/v1/app.bin', 'a']], [inFolder('v1-copy/app.bin', 'b')])), ['MISMATCH']);
  // Two names of many are no copy.
  const few = await verify([['a/b/index.js', '1'], ['a/b/README', '2'], ...names.map((name) => ['a/b/' + name, name])], [inFolder('other/index.js', 'x'), inFolder('other/README', 'y')]);
  assert.ok(states(few).every((state) => state === 'Missing'), states(few).join());
});

test('empty settings with a digit in the name are kept below a long secret', async () => {
  const secret = 'aB3xY7kLmN0pQrStUvWx9zA1bC2dE3fG4hI5jK6l';
  for (const name of ['DB2NAME', 'S3STATE', 'OAUTH2SCOPE', 'R2SCOPE', 'K8SNAME', 'DB0', 'apiKeys']) for (let more = 0; more < 4; more++) {
    const { text } = await homelab['env-example-generator'].run({ input: `SECRET=${secret}${'Ab3d'.slice(0, more)}\n${name}=\nZ=1\n`, files: [] }, {});
    assert.match(text, new RegExp(`^${name}=$`, 'm'), `${name} ${more}`);
  }
  // A secret can be wrapped at any width. What is not written like a name stays out of the copy when it can be the end of the
  // secret, and the note names its line.
  const unclear = ['x2Y', 'DB2nameA', 'dB1A'];
  for (const length of [40, 41, 42, 43, 64, 76, 88]) for (const name of ['eMailTo', 'sshKeyA', 'webUI', 'IPv4', 'baseURL', ...unclear]) {
    const { text, note = '' } = await homelab['env-example-generator'].run({ input: `SECRET=${secret.repeat(3).slice(0, length)}\n${name}=\nZ=1\n`, files: [] }, {});
    const canEndIt = unclear.includes(name) && (length + name.length + 1) % 4 === 0;
    assert.equal(text, canEndIt ? 'SECRET=\nZ=\n' : `SECRET=\n${name}=\nZ=\n`, `${name} ${length}`);
    assert.equal(/can be the end of a secret: line 2\./.test(note), canEndIt, `${name} ${length}: ${note}`);
  }
  // A last line that is written like a name is kept, with a word about it.
  const wrapped = async (first, last) => { const { text, note = '' } = await homelab['env-example-generator'].run({ input: `A=1\nSECRET=${first}\n${last}\nZ=1\n`, files: [] }, {}); return [text.includes(last), note.match(/Line \d+ [^.]*\./)?.[0]]; };
  const said = 'Line 3 could be the end of the value of SECRET.', wide = secret.repeat(2);
  for (const width of [40, 60, 64, 72, 76]) { // openssl wraps at 64 characters and base64 at 76.
    assert.deepEqual(await wrapped(wide.slice(0, width), 'XjwuMys='), [true, said]);
    assert.deepEqual(await wrapped(wide.slice(0, width), 'DSM='), [true, said]);
    assert.deepEqual(await wrapped(wide.slice(0, width), 'x2Y='), [false, said]);
    // Base64 never ends in a b before a single =, and these lengths do not fit together.
    for (const name of ['DSb', 'DEBUG', 'apiKey']) assert.deepEqual(await wrapped(wide.slice(0, width), name + '='), [true, undefined], name);
  }
  // The end of a key that was wrapped is still no setting.
  const { text } = await homelab['env-example-generator'].run({ input: `SECRET=${secret}\n${secret}\naB0=\nZ=1\n`, files: [] }, {});
  assert.doesNotMatch(text, /^aB0=/m);
});
test('an IPv6 address typed alone goes into the SPF record as ip6', async () => {
  const spf = async (spfIncludes) => (await homelab['mail-auth-records'].run({ domain: 'example.com', spfIncludes, dkimSelector: '', dkimKey: '', dmarcPolicy: 'none', dmarcMail: '' }, {})).table.rows[0][2];
  assert.equal(await spf('2001:db8::/32\n2001:db8::1\n192.0.2.1\nmail.example.com'), 'v=spf1 ip6:2001:db8::/32 ip6:2001:db8::1 ip4:192.0.2.1 include:mail.example.com ~all');
  assert.equal(await spf('ip6:2001:db8::1\ninclude:_spf.example.com -all'), 'v=spf1 ip6:2001:db8::1 include:_spf.example.com -all');
});
test('IdentityFile none is listed beside other files, as ssh -G prints it', () => {
  const listed = (config) => JSON.stringify(resolveSshConfig(config, 'server'));
  assert.match(listed('IdentityFile ~/a\nIdentityFile none\n'), /none/);
  assert.match(listed('IdentityFile ~/a\nIdentityFile none\n'), /~\/a/);
});

test('private characters of an icon font stay beside style commands', () => {
  const icon = '\ue100', convert = (text) => convertSubtitles(`1\n00:00:01,000 --> 00:00:02,000\n${text}\n`, { target: 'ASS' });
  const shown = JSON.stringify(convert(`${icon}icon {\\pos(5,5)}x ${icon}`));
  assert.ok(shown.includes(`${icon}icon {\\\\pos(5,5)}x ${icon}`), shown);
});

test('every speaker behind the listener keeps a channel of its own in Opus and Ogg files', () => {
  const args = (format, channels, layout) => audioArgs(format, { channels, layout }).join(' ');
  for (const format of ['OPUS', 'OGG']) {
    // Back left and right go to the sides of 6.1 beside a speaker in the middle behind.
    for (const [channels, layout] of [[6, 'hexagonal'], [7, '6.1(back)']]) assert.match(args(format, channels, layout), /-filter:a:0 pan=6\.1\|(?=.*BC=[\d.]+\*c[56])(?=.*SL=[\d.]+\*c[34])(?=.*SR=[\d.]+\*c[45]).*-channel_layout:a:0 6\.1/, `${format} ${layout}`);
    assert.doesNotMatch(args(format, 2, 'stereo'), /pan=|mapping_family/);
  }
  assert.match(args('OPUS', 5, '5.0'), /-mapping_family:a:0 1/);
  // Speakers above the listener are heard too. The engine describes 5.1.2 in this way.
  const above = '8 channels (FL+FR+FC+LFE+BL+BR+TFL+TFR)';
  assert.match(args('OPUS', 8, above), /pan=5\.1\|.*\+/);
  assert.match(args('MP3', 8, above), /pan=.*\+/);
  assert.equal(stereoFilter({ channels: 6, channel_layout: '5.1' }), 'aformat=channel_layouts=stereo');
  assert.match(stereoFilter({ channels: 8, channel_layout: above }), /^pan=.*,aformat=channel_layouts=stereo$/);
});

test('the pages of a TIFF are counted without previews', async () => {
  const module = await import('utif'), UTIF = module.default || module;
  // A TIFF with one picture of 2 x 1 gray pixels for each page
  const page = (value, kind) => ({ value, kind });
  const file = (...pages) => {
    const bytes = new DataView(new ArrayBuffer(8 + pages.length * 130));
    bytes.setUint32(0, 0x49492a00); bytes.setUint32(4, 8, true);
    pages.forEach(({ value, kind }, i) => {
      const at = 8 + i * 130, tags = [[254, kind], [256, 2], [257, 1], [258, 8], [259, 1], [262, 1], [273, at + 126], [277, 1], [278, 1], [279, 2]];
      bytes.setUint16(at, tags.length, true);
      tags.forEach(([tag, number], k) => { const to = at + 2 + k * 12; bytes.setUint16(to, tag, true); bytes.setUint16(to + 2, 4, true); bytes.setUint32(to + 4, 1, true); bytes.setUint32(to + 8, number, true); });
      bytes.setUint32(at + 122, i + 1 < pages.length ? at + 130 : 0, true);
      bytes.setUint8(at + 126, value); bytes.setUint8(at + 127, value);
    });
    return bytes.buffer;
  };
  assert.deepEqual([tiffPixels(UTIF, file(page(9, 1), page(200, 0), page(90, 0))).pages, tiffPixels(UTIF, file(page(9, 1), page(200, 0), page(90, 0))).data[0]], [2, 200]);
  assert.equal(tiffPixels(UTIF, file(page(1, 0))).pages, 1);
  assert.match(pictureNote({ pages: 3 }), /has 3 pages and only the first one is used\. TIFF Converter/);
  assert.equal(pictureNote({ pages: 1, incomplete: false }) + pictureNote({}), '');
});

test('a receipt with a wider margin shows the same content, another receipt does not', () => {
  // Lines of words, as rows of bars
  const receipt = (seed, margin) => {
    const width = 300 + 2 * margin, height = 450 + 2 * margin, data = new Uint8ClampedArray(width * height * 4).fill(255);
    let value = seed;
    const next = (most) => (value = value * 48271 % 2147483647) % most;
    for (let line = 0; line < 14; line++) for (let x = 30; x < 260;) {
      const long = 12 + next(40);
      for (let y = 0; y < 9; y++) for (let at = x; at < Math.min(270, x + long); at++) data.fill(0, ((margin + 40 + line * 27 + y) * width + margin + at) * 4, ((margin + 40 + line * 27 + y) * width + margin + at) * 4 + 3);
      x += long + 7;
    }
    return contentOnPlain({ data, width, height });
  };
  const first = receipt(5, 0);
  assert.equal(compareContent(first, receipt(5, 18), true), 1);
  assert.ok(compareContent(first, receipt(77, 18), true) < 1);
});

test('the script engine is asked for room in every async function and before every new Promise()', async () => {
  const names = { watch: 'W', handled: 'H', each: 'E', failed: 'F', result: 'R' }, codes = ['async function f(n) {\n  return f(n + 1);\n}', 'const f = async n => n && await f(n - 1);', 'const f = async ({ a }, b = 1) => a;', 'const f = n => new Promise(r => f(n - 1).then(r));', 'async function* g() { yield* g(); }', 'async function f() { "use strict"; return 1 }'];
  for (const code of codes) {
    const edited = await editScript(code, { ...names, enter: 'ROOM' });
    assert.equal(edited.match(/ROOM\(\)/g).length, 1, edited);
    assert.equal(typedCode(edited), code);
    assert.equal(edited.split('\n').length, code.split('\n').length);
    assert.doesNotThrow(() => new Function(edited));
    assert.doesNotMatch(await editScript(code, names), /ROOM|undefined/);
  }
});
