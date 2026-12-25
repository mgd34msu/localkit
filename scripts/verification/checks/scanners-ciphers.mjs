// Scanners, Metadata Scrubber, GPS Map, Password Strength and the ciphers, through the page.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createDecipheriv } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gpsJpeg, partsWith, samples, unzip, zip } from '../metadata-samples.mjs';
import { qpdfCheck, readPdf, words } from '../pdf-read.mjs';
import { marked, noSecrets, notPersonal, pemBlock, personalData, phoneRows, secrets } from '../scanner-samples.mjs';

const folder = mkdtempSync(join(tmpdir(), 'scanners-ciphers-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
const file = (name, contents) => { const path = join(folder, name); writeFileSync(path, contents); return path; };
const check = (ids, tool, name, run, options = {}) => ({ tool, name: `${ids} ${name}`, async run({ open }) { const session = await open(options); await run((values, other = tool) => session.runTool(other, values), session); assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []); } });

// Many samples in one run. A line of dots keeps them apart, so that none of them reaches into the next one.
const together = (texts) => texts.join('\n\n.....\n\n');
const key = '000102030405060708090a0b0c0d0e0f';

export const checks = [
  check('LK-231 LK-232', 'pii-scanner', 'finds the listed personal data and nothing in ordinary text', async (run) => {
    const texts = personalData.map(([, sample]) => marked(sample));
    const found = await run({ input: together(texts.map(({ text }) => text)), redact: true });
    assert.equal(found.stats.Matches, String(personalData.length));
    for (const { value } of texts) assert.ok(!found.text.includes(value), value);
    const plain = together(notPersonal), none = await run({ input: plain, redact: true });
    assert.deepEqual([none.stats.Matches, none.text], ['0', plain]);
  }),
  check('LK-231 LK-232', 'pii-scanner', 'reads phone numbers side by side as phone numbers, not as a card', async (run) => {
    const { stats, text } = await run({ input: `Office Mobile Fax\n${phoneRows.join('\n')}\nVisa 4111 1111 1111 1111 312-555-0147`, redact: true });
    assert.equal(stats['Credit card'], '1');
    assert.equal(text.replace(/\[PHONE\]( \[PHONE\])*/g, '#'), `Office Mobile Fax\n${phoneRows.map(() => '#').join('\n')}\nVisa [CARD] #`);
    assert.equal((await run({ input: phoneRows.join('\n'), names: '' }, 'text-redactor')).text.replace(/\[phone\]( \[phone\])*/g, '#'), phoneRows.map(() => '#').join('\n'));
  }),
  check('LK-231', 'pii-scanner', 'hides cards whose groups are all round numbers, and leaves sizes and fractions', async (run) => {
    const cards = ['Card 4000 0200 0000 0000', 'Card 4210 9820 1180 0650, exp 12/27', 'Card: 4704-5088-2512-9664', '4640 5460 9000 3740 12/27', 'card 6304 0000 0000 0000 00', '4130-8070-2240-8490-530 12-27'];
    const { stats, text } = await run({ input: cards.join('\n'), redact: true });
    assert.equal(stats['Credit card'], String(cards.length));
    assert.equal(text, 'Card [CARD]\nCard [CARD], exp 12/27\nCard: [CARD]\n[CARD] 12/27\ncard [CARD]\n[CARD] 12-27');
    const plain = 'cards 1024 2048 4096 8192\n\nx = 212.25662451639585 * k\n\norder 4111111111111111';
    assert.equal((await run({ input: plain, redact: true })).text, plain);
  }),
  check('LK-231', 'pii-scanner', 'hides cards of 13 to 17 digits next to dates, sizes and other numbers', async (run) => {
    const cards = ['Diners 3660 3390 0660 81 12/27', 'Total 3693 5631 6025 00', 'size 3752 3210 6901 065', 'Visa 4832 407 397 720, exp 03/28', '6032  6759 4305 0904 7613 88  8009', '6304 5982 0919 4748 5', '1024 2048 4096 8192\n3628 7869 8689 28\n256 512 1024 2048'];
    const { stats, text } = await run({ input: cards.join('\n\n'), redact: true });
    assert.equal(text, ['Diners [CARD] 12/27', 'Total [CARD]', 'size [CARD]', 'Visa [CARD], exp 03/28', '6032  [CARD]  8009', '[CARD]', '1024 2048 4096 8192\n[CARD]\n256 512 1024 2048'].join('\n\n'));
    assert.equal(stats['Credit card'], '7');
  }),
  check('LK-232', 'pii-scanner', 'hides phone numbers with their country code, also dialled with 00 and next to amounts', async (run) => {
    const phones = ['+49 151 6468 3312', '+20 150 4595 3676', '+86 139 1234 5678', '0049 151 1234 5678', '0033 6 12 34 56 78', '0031 6 12345678', '0033612345678'], input = phones.map((phone) => `Ada ${phone}, Lyon`).join('\n');
    assert.equal((await run({ input, redact: true })).text, phones.map(() => 'Ada [PHONE], Lyon').join('\n'));
    assert.equal((await run({ input }, 'extract-phone-numbers')).text, phones.join('\n'));
    assert.equal((await run({ input, names: '' }, 'text-redactor')).text, phones.map(() => 'Ada [phone], Lyon').join('\n'));
    const table = 'Name,Total,Phone,Sum\nAda,$450,312-555-0147,159.23\nBob,€45,06 84 71 96 20,159.23';
    assert.equal((await run({ input: table, redact: true })).text, 'Name,Total,Phone,Sum\nAda,$450,[PHONE],159.23\nBob,€45,[PHONE],159.23');
  }),
  check('LK-232', 'pii-scanner', 'hides whole addresses with numbers behind them, and ends a phone number in front of a year', async (run) => {
    const input = '93.184.216.213 200 5120\n2024-05-01 10:00:00 93.184.216.171 8080 1534 GET /\n+971 52 197 1931 2024\n+1 312 555 0147 2024';
    assert.equal((await run({ input, redact: true })).text, '[IP] 200 5120\n2024-05-01 10:00:00 [IP] 8080 1534 GET /\n[PHONE] 2024\n[PHONE] 2024');
    const phones = '+971 52 197 1931 2024\n+1 312 555 0147 2024';
    assert.equal((await run({ input: phones }, 'extract-phone-numbers')).text, '+971 52 197 1931\n+1 312 555 0147');
    assert.equal((await run({ input: phones, names: '' }, 'text-redactor')).text, '[phone] 2024\n[phone] 2024');
  }),
  check('LK-231', 'pii-scanner', 'hides whole cards behind codes, words and other numbers, and in front of times', async (run) => {
    const lines = { '861607 - 4589108972991': '861607 - [CARD]', 'a1b2c3 - 374048169241368 - 3M02': 'a1b2c3 - [CARD] - 3M02', 'LC14 4574 1662 4957 3673': 'LC14 [CARD]', 'AB12 2024-04-17 252-96-9973': 'AB12 2024-04-17 [SSN]', '6304-1336-2370-0597-7 - 16:56': '[CARD] - 16:56', '6304 6567 3409 9368 4 - 8485': '[CARD] - 8485', 'Maestro-6759 4153 2706 5508 14': 'Maestro-[CARD]', '4111 1111 1111 1111 12/27': '[CARD] 12/27' };
    assert.equal((await run({ input: Object.keys(lines).join('\n\n'), redact: true })).text, Object.values(lines).join('\n\n'));
  }),
  check('LK-231 LK-232', 'pii-scanner', 'reads values behind written line breaks, and addresses below the heading Version', async (run) => {
    const { text } = await run({ input: '{"t":"SSN\\n078-05-1120\\nKonto\\nDE89 3704 0044 0532 0130 00"}\n\nIP\tVersion\n93.184.216.34\t1.24.0\n93.184.216.35\t1.24.0\n\nversion 1.2.3.4', redact: true });
    assert.equal(text, '{"t":"SSN\\n[SSN]\\nKonto\\n[IBAN]"}\n\nIP\tVersion\n[IP]\t1.24.0\n[IP]\t1.24.0\n\nversion 1.2.3.4');
  }),
  check('LK-232', 'pii-scanner', 'hides phone numbers in tables next to IDs and postcodes, but no byte counts', async (run) => {
    const phones = ['312 555 0147', '415 555 0132', '646 555 0188', '702 555 0163'], french = ['06 12 34 56 78', '06 98 76 54 32', '01 44 55 66 77'];
    const tables = {
      tabs: phones.map((phone, i) => `${101 + i}\t${phone}`), postcode: phones.map((phone, i) => `${phone}\t6060${i}`), heading: ['ID\tPhone\tYear', ...phones.map((phone, i) => `${101 + i}\t${phone}\t198${i}`)],
      name: phones.map((phone, i) => `${i + 1}\tAda Lovelace\t${phone}\t9402`), spaces: french.map((phone, i) => `${i + 1}  ${phone}  7500${i}`), row: ['101 312 555 0147 60601', '5000 312 555 0147 60601'],
    };
    for (const [name, lines] of Object.entries(tables)) {
      const input = lines.join('\n'), { stats, text } = await run({ input, redact: true });
      assert.equal(text, [...phones, ...french].reduce((rest, phone) => rest.replaceAll(phone, '[PHONE]'), input), name);
      assert.equal(stats.Matches, String(lines.length - (name === 'heading')), name);
    }
    const bytes = 'Filesystem 1B-blocks Used Available\n/dev/sda1 13492019200 3125550147 9876543210\n/dev/sdb1 23492019200 4155550132 8876543210';
    assert.equal((await run({ input: bytes, redact: true })).text, bytes);
    assert.equal((await run({ input: 'ID,Phone,Bytes\n1,3125550147,13492019200', redact: true })).text, 'ID,Phone,Bytes\n1,[PHONE],13492019200');
  }),
  check('LK-232 LK-658', 'pii-scanner', 'hides whole phone numbers behind amounts, row numbers and postcodes, over plain HTTP', async (run) => {
    const lines = {
      '$450 020 7946 0958': '$450 [PHONE]', '$450 612 34 56 78': '$450 [PHONE]', 'Paid £1,250 020 7946 0958': 'Paid £1,250 [PHONE]', '$1,350 138 1234 5678': '$1,350 [PHONE]', '$1,350 612 34 56 78': '$1,350 [PHONE]', '01 06 12 34 56 78': '01 [PHONE]',
      '460 020 7268 5939': '[PHONE]', '04313 912 345 612 70869': '[PHONE]', '00184 0171-4610152': '00184 [PHONE]', '37543-07743 256974': '37543-[PHONE]',
    };
    assert.equal((await run({ input: Object.keys(lines).join('\n\n'), redact: true })).text, Object.values(lines).join('\n\n'));
    const phones = 'Paid £1,250 020 7946 0958\n$1,050 415 555 0132\n01 06 12 34 56 78\n02 06 98 76 54 32\n03 07 11 23 58 13\n00184 0171-4610152\n17225-0171 1787541\n01385 002012 2024';
    assert.equal((await run({ input: phones }, 'extract-phone-numbers')).text, '020 7946 0958\n415 555 0132\n06 12 34 56 78\n06 98 76 54 32\n07 11 23 58 13\n0171-4610152\n0171 1787541\n01385 002012');
    assert.equal((await run({ input: `${phones}\n61 412 345 678 2024`, names: '' }, 'text-redactor')).text, 'Paid £1,250 [phone]\n$1,050 [phone]\n[phone]\n[phone]\n[phone]\n00184 [phone]\n17225-[phone]\n[phone] 2024\n[card]');
  }, { plainHttp: true }),
  check('LK-229', 'secret-scanner', 'hides a quoted value on the next line, two ordinary words, and signs in the password of an address', async (run) => {
    const values = {
      "const password =\n  '#';": 'correct-horse-battery-9', 'password:\n  "#"': 'correct-horse-battery-9', 'token =\n  "#"': 'a1b2c3d4e5f6a7b8', 'password="#"': 'Golden Key', "password: '#'": 'yourmother', '"password": "#"': 'required', 'pwd="#"': '/hunter2', 'token="#"': '12345678', 'api_key="#"': '1234',
      'mongodb://ada:#@db/x': "pa'ss", 'mysql://ada:#@h/x': 'pa<ss>wd', 'postgres://ada:#@db/x': '{s3cret9}',
    };
    for (const [text, value] of Object.entries(values)) {
      const result = await run({ mode: 'Text', input: text.replace('#', () => value) });
      assert.equal(result.stats.Findings, '1', text);
      assert.ok(!result.text.includes(value), `${value} in ${result.text}`);
    }
    const parts = await run({ mode: 'Text', input: "const secret =\n  'correct-horse' +\n  'battery-staple';" });
    assert.doesNotMatch(parts.text, /horse|staple/);
    const plain = 'password="${DB_PASSWORD}"\npostgres://ada:{password}@db/x\npassword: "changeme"';
    assert.equal((await run({ mode: 'Text', input: plain })).stats.Findings, '0');
  }),
  check('LK-229', 'secret-scanner', 'hides passwords that begin like a port or with a sign, and leaves ports and program code', async (run) => {
    const values = {
      'postgres://app:#@db.local/app': '42#Secret', 'mysql://app:#@10.0.0.5:5432/a': '8#f5e8', 'postgres://app:#@db/x': '1?Secret', 'mongodb://app:#@db.local/x': '7;abcDEF', 'postgresql://app:#@db/x': '2024,abc', 'redis://:#@cache:6379': '2024,abc',
      "don't share: password='#'": '+Summer24', '5" disk, password = "#"': '+Summer24', '"password: "#"': ')bo_o4oj?',
    };
    for (const [text, value] of Object.entries(values)) {
      const result = await run({ mode: 'Text', input: text.replace('#', () => value) });
      assert.equal(result.stats.Findings, '1', text);
      assert.ok(!result.text.includes(value), `${value} in ${result.text}`);
    }
    const plain = '{"cache":"redis://cache:6379","mail":"ada@example.org"}\nfmt("password: ", value, "x")\nu = "password="+pw+"&user="+n', none = await run({ mode: 'Text', input: plain });
    assert.deepEqual([none.stats.Findings, none.text], ['0', plain]);
  }),
  check('LK-231 LK-232', 'pii-scanner', 'hides whole addresses, cards and accounts next to other numbers, and ends a phone number in front of a version', async (run) => {
    const lines = {
      '112.26.163.60.14.01.1996': '[IP].14.01.1996', '66.150.115.98.216.20.95.57': '[IP].[IP]', 'the driver 96.130.98.149': 'the driver [IP]', 'release 95.50.175.167': 'release [IP]', 'user_id=4700062426308347': 'user_id=[CARD]', 'ref 4662112935107692': 'ref [CARD]',
      'size 4021869891966793': 'size [CARD]', 'DE4094 NL06 ABNA 1742 0765 11': '[IBAN]', '5384 1991-06-10 14': '5384 1991-06-10 14', '+49 155 7537 3987 5.0.22': '[PHONE] 5.0.22', '+44 20 3818 9366 3.12.3': '[PHONE] 3.12.3',
    };
    assert.equal((await run({ input: Object.keys(lines).join('\n\n'), redact: true })).text, Object.values(lines).join('\n\n'));
    assert.equal((await run({ input: '+49 155 7537 3987 5.0.22\n+44 20 3818 9366 3.12.3' }, 'extract-phone-numbers')).text, '+49 155 7537 3987\n+44 20 3818 9366');
    assert.equal((await run({ input: 'size 4021869891966793\n7507 6304 3317 1246 07008', names: '' }, 'text-redactor')).text, 'size [card]\n7507 [card]');
  }),
  check('LK-646', 'secret-scanner', 'finds the listed secrets and nothing in ordinary text', async (run) => {
    const single = secrets.filter(([, sample]) => !sample.includes('\n'));
    assert.ok(single.length >= 40);
    const texts = single.map(([, sample]) => marked(sample)), found = await run({ mode: 'Text', input: together(texts.map(({ text }) => text)) });
    for (const { value } of texts) assert.ok(!found.text.includes(value), value);
    assert.ok(Number(found.stats.Findings) >= single.length);
    const plain = together(noSecrets), none = await run({ mode: 'Text', input: plain });
    assert.deepEqual([none.stats.Findings, none.text], ['0', plain]);
  }),
  check('LK-017', 'secret-scanner', 'hides the whole private key, not only its first line', async (run) => {
    const pem = pemBlock('RSA PRIVATE KEY'), result = await run({ mode: 'Text', input: `start\n${pem}\nend` });
    assert.equal(result.text, 'start\n[REDACTED Private key]\nend');
    assert.equal(result.files[0].bytes.toString(), result.text);
    assert.equal((await run({ mode: 'Text', input: pem.slice(0, 200) })).text, '[REDACTED Private key]');
  }, { plainHttp: true }),
  check('LK-229 LK-646', 'secret-scanner', 'says which files of a ZIP were not scanned', async (run) => {
    const secret = 'key AKIAIOSFODNN7EXAMPLE\n';
    const locked = await run({ mode: 'ZIP archive', files: file('locked.zip', await zip({ 'a.txt': secret }, { password: 'pw' })) });
    assert.deepEqual([locked.stats['Files scanned'], locked.stats['Not scanned']], ['0', '1']);
    assert.match(locked.content, /Protected with a password/);
    assert.doesNotMatch(locked.content, /^No secrets matched/);
    const mixed = await run({ mode: 'ZIP archive', files: file('mixed.zip', await zip({ 'big.sql': 'line of text\n'.repeat(400000) + secret, 'pic.png': Buffer.from([137, 80, 78, 71, 0, 0]), 'huge.sql': 'line of text\n'.repeat(2200000) })) });
    assert.deepEqual(mixed.table.map((row) => row.slice(0, 2)), [['AWS access key ID', 'big.sql'], ['Partly scanned', 'pic.png'], ['Not scanned', 'huge.sql']]);
  }),
  check('LK-018 LK-927', 'metadata-scrubber', 'takes every name out of Office, OpenDocument and PDF files', async (run) => {
    const paths = [];
    for (const [name, make] of Object.entries(samples)) paths.push(file(name, await make()));
    const { files, table, stats } = await run({ files: paths });
    assert.deepEqual([files.length, stats.Scrubbed], [paths.length, String(paths.length)]);
    for (const { name, bytes } of files) {
      const result = table.find((row) => row[0] === name);
      assert.match(result[1], /^Removed: /);
      if (name.endsWith('.pdf')) {
        const { text } = await readPdf(bytes);
        assert.ok(!text.includes('Zq'));
        qpdfCheck(bytes);
        assert.match(words(bytes), /Visible page/);
        continue;
      }
      assert.deepEqual(await partsWith(bytes, 'Zq'), [], name);
      assert.match(result[2], /text of 1 comment/);
      const parts = await unzip(bytes);
      for (const [part, content] of Object.entries(parts)) if (/\.(?:xml|rels)$/.test(part)) execFileSync('xmllint', ['--noout', '-'], { input: content });
      if (parts['_rels/.rels']) assert.doesNotMatch(parts['_rels/.rels'].toString() + parts['[Content_Types].xml'], /thumbnail|custom/);
      else assert.equal(bytes.subarray(30, 77).toString(), 'mimetypeapplication/vnd.oasis.opendocument.text');
    }
  }),
  check('LK-018', 'metadata-scrubber', 'cleans a PDF for fast web view and names a file that it cannot clean', async (run) => {
    const plain = file('plain.pdf', await samples['paper.pdf']());
    execFileSync('qpdf', ['--linearize', '--object-streams=generate', plain, join(folder, 'web.pdf')]);
    execFileSync('qpdf', ['--encrypt', 'a', 'b', '256', '--', plain, join(folder, 'locked.pdf')]);
    const { files, table, content } = await run({ files: [join(folder, 'web.pdf'), join(folder, 'locked.pdf'), file('note.txt', 'text')] });
    assert.deepEqual(files.map(({ name }) => name), ['web.pdf', 'note.txt']);
    assert.ok(!(await readPdf(files[0].bytes)).text.includes('Zq'));
    assert.match(table[1][1], /^Failed: The PDF is protected with a password/);
    assert.match(table[2][1], /^Passed through/);
    assert.match(content, /1 file could not be cleaned/);
  }, { plainHttp: true }),
  check('LK-230', 'gps-map-plot', 'reads positions north, south, east and west from JPEG and WebP', async (run) => {
    const base = execFileSync('magick', ['-size', '64x48', 'xc:gray', 'jpg:-']);
    const places = { 'paris.jpg': [48.8583, 2.2945], 'rio.jpg': [-22.9519, -43.2105], 'sydney.jpg': [-33.8568, 151.2153] };
    const paths = Object.entries(places).map(([name, [latitude, longitude]]) => file(name, gpsJpeg(latitude, longitude, base)));
    execFileSync('magick', [paths[1], join(folder, 'rio.webp')]);
    const { stats, table } = await run({ files: [...paths, join(folder, 'rio.webp'), file('none.jpg', base)] });
    assert.deepEqual([stats.Photos, stats['With GPS']], ['5', '4']);
    assert.deepEqual(table.map((row) => row.slice(0, 3)), [...Object.entries(places), ['rio.webp', places['rio.jpg']]].map(([name, place]) => [name, ...place.map((value) => value.toFixed(6))]));
    assert.match((await run({ files: file('none.jpg', base) })).text, /^None of these photos carried GPS coordinates/);
  }),
  check('LK-230', 'gps-map-plot', 'does not call a photo clean that it could not read', async (run) => {
    const damaged = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic\0\0\0\0mif1heic'), Buffer.alloc(40, 1)]);
    const { content, stats } = await run({ files: file('photo.heic', damaged) });
    assert.equal(stats['Not readable'], '1');
    assert.match(content, /may still hold a position: photo\.heic/);
  }),
  check('LK-233', 'password-strength', 'rates guessable passwords low and random ones high', async (run) => {
    for (const [password, verdict] of [['a'.repeat(32), 'Very weak'], ['P@ssw0rd2024!', 'Very weak'], ['letmein123456789', 'Very weak'], ['qwertyqwertyqwerty', 'Very weak'], ['xK9$vR2mQz7!', 'Strong'], ['gK#8vP!2zR@5mW^7', 'Excellent']]) {
      const { stats, content } = await run({ password });
      assert.equal(stats.Verdict, verdict, password);
      assert.ok(!content.includes(password));
    }
  }, { plainHttp: true }),
  check('LK-234', 'a1z26-codec', 'reads its own numbers again', async (run) => {
    const { text } = await run({ input: 'Hello AK AAA', mode: 'Letters to Numbers' });
    assert.equal(text, '8-5-12-12-15 1-11 1-1-1');
    assert.equal((await run({ input: text, mode: 'Numbers to Letters' })).text, 'HELLO AK AAA');
  }),
  check('LK-235', 'xor-cipher', 'decrypts what it encrypted', async (run) => {
    const { text } = await run({ input: 'Hello, XOR!', mode: 'Encrypt', key: 'key' });
    assert.equal((await run({ input: text, mode: 'Decrypt', key: 'key' })).text, 'Hello, XOR!');
  }),
  check('LK-236 LK-928', 'legacy-hashes', 'gives the published values', async (run) => {
    for (const [algorithm, input, expected] of [['Jenkins one-at-a-time', 'The quick brown fox jumps over the lazy dog', '519e91f5'], ['FNV-1 64-bit', 'foobar', '340d8765a4dda9c2'], ['MurmurHash3 x86 32-bit', 'The quick brown fox jumps over the lazy dog', '2e4ff723']]) {
      assert.match((await run({ input, algorithm, seed: 0 })).content, new RegExp(expected), algorithm);
    }
  }),
  ...[false, true].flatMap((plainHttp) => {
    const where = plainHttp ? ' over plain HTTP' : '', options = { plainHttp }, long = key + '1011121314151617';
    return [
      check('LK-649', 'aes-cipher', 'wraps and unwraps keys as RFC 3394 says' + where, async (run) => {
        const wrapped = await run({ mode: 'Wrap key', key, input: '00112233445566778899aabbccddeeff' });
        assert.equal(wrapped.text, '1fa68b0a8112b447aef34bd8fb5a7b829d3e862371d2cfe5');
        assert.equal((await run({ mode: 'Unwrap key', key, input: wrapped.text })).text, '00112233445566778899aabbccddeeff');
      }, options),
      check('LK-648', 'aes-cipher', 'takes keys of 24 bytes' + where, async (run) => {
        const { text } = await run({ mode: 'Encrypt CBC', key: long, input: 'Grüße' });
        const cipher = createDecipheriv('aes-192-cbc', Buffer.from(long, 'hex'), Buffer.from(text.match(/IV \(hex\): (\S+)/)[1], 'hex'));
        assert.equal(cipher.update(text.trim().split(/\s+/).at(-1), 'base64', 'utf8') + cipher.final('utf8'), 'Grüße');
      }, options),
      check('LK-929', 'aes-cipher', 'decrypts copied text with empty lines around it' + where, async (run) => {
        const { text } = await run({ mode: 'Encrypt CBC', key, input: 'Grüße' });
        const iv = text.match(/IV \(hex\): (\S+)/)[1], body = text.trim().split(/\s+/).at(-1);
        assert.equal((await run({ mode: 'Decrypt CBC', key, iv, input: `\n\n${body}\n\n` })).text, 'Grüße');
      }, options),
    ];
  }),
  check('LK-647', 'shamir-secret-sharing', 'notices too few and mistyped shares', async (run) => {
    const { text } = await run({ mode: 'Split secret', secret: 'correct horse', shares: 5, threshold: 3 }), shares = text.trim().split('\n');
    assert.equal((await run({ mode: 'Combine shares', shareInput: shares.slice(1, 4).join('\n') })).text, 'correct horse');
    assert.match((await run({ mode: 'Combine shares', shareInput: shares.slice(0, 2).join('\n') })).error, /3/);
    const typo = shares[1].slice(0, 5) + (shares[1][5] === 'A' ? 'B' : 'A') + shares[1].slice(6);
    assert.match((await run({ mode: 'Combine shares', shareInput: [shares[0], typo, shares[2]].join('\n') })).error, /2/);
  }),
];
