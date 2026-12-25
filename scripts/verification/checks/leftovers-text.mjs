// Scanners, redaction and security tools through the page: small faults that were found while other things were repaired.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gpsJpeg, samples, zip } from '../metadata-samples.mjs';
import { qpdfCheck, readPdf, words } from '../pdf-read.mjs';

const folder = mkdtempSync(join(tmpdir(), 'leftovers-text-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
const file = (name, contents) => { const path = join(folder, name); writeFileSync(path, contents); return path; };
const check = (tool, name, run, options = {}) => ({ tool, name, async run({ open }) { const session = await open(options); await run((values, other = tool) => session.runTool(other, values), session); assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []); } });

export const checks = [
  check('metadata-scrubber', 'cleans a PDF that only restricts editing, and asks for the password of a locked one', async (run) => {
    const plain = file('plain.pdf', await samples['paper.pdf']()), paths = [];
    for (const [name, bits] of [['restricted-40.pdf', '40'], ['restricted-128.pdf', '128'], ['restricted-256.pdf', '256']]) {
      paths.push(join(folder, name));
      execFileSync('qpdf', ['--allow-weak-crypto', '--encrypt', '', 'owner', bits, ...(bits === '40' ? ['--modify=n'] : ['--modify=none', '--print=none']), '--', plain, paths.at(-1)]);
    }
    execFileSync('qpdf', ['--encrypt', 'user', 'owner', '256', '--', plain, join(folder, 'locked.pdf')]);
    const { files, table, stats } = await run({ files: [...paths, join(folder, 'locked.pdf')] });
    assert.deepEqual([files.map(({ name }) => name), stats.Scrubbed], [['restricted-40.pdf', 'restricted-128.pdf', 'restricted-256.pdf'], '3']);
    for (const [i, { bytes }] of files.entries()) {
      assert.match(table[i][1], /^Removed: restrictions on editing and printing; document information/);
      assert.ok(!(await readPdf(bytes)).text.includes('Zq'));
      assert.match(qpdfCheck(bytes), /not encrypted/);
      assert.match(words(bytes), /Visible page/);
    }
    assert.match(table[3][1], /^Failed: The PDF is protected with a password\. Remove the password first/);
  }, { plainHttp: true }),
  check('gps-map-plot', 'reads positions from WebP, AVIF and HEIC files', async (run) => {
    const base = execFileSync('magick', ['-size', '64x48', 'xc:gray', 'jpg:-']), source = file('rio.jpg', gpsJpeg(-22.9519, -43.2105, base)), paths = [];
    for (const type of ['webp', 'avif', 'heic']) { paths.push(join(folder, `rio.${type}`)); execFileSync('magick', [source, paths.at(-1)]); }
    const { stats, table } = await run({ files: paths });
    assert.deepEqual([stats.Photos, stats['With GPS']], ['3', '3']);
    for (const row of table) assert.deepEqual(row.slice(1, 3), ['-22.951900', '-43.210500']);
  }),
  check('pii-scanner', 'hides joined addresses, domains such as 2x.com and phone numbers beside other numbers whole', async (run) => {
    const { text } = await run({ input: 'bob@example.org-m-l15@mail.example.co.uk\nmail bob@2x.com and logo@2x.png\ncontact 011 1234-4196 - 912 366 177\n2024-05-17 - 0033 6 67 22 01 81\n0043 1 588926 928-465-6612\n06 1 002 6442 1987\n00000000  00 11 22 33 44 55 66 77', redact: true });
    assert.equal(text, '[EMAIL]-[EMAIL]\nmail [EMAIL] and logo@2x.png\ncontact [PHONE] - [PHONE]\n2024-05-17 - [PHONE]\n[PHONE] [PHONE]\n[PHONE] 1987\n00000000  00 11 22 33 44 55 66 77');
  }, { plainHttp: true }),
  check('pii-scanner', 'hides a phone number behind a room number and leaves the rows of od and hexdump', async (run) => {
    const dump = '0000000 042577 043114 000402 000001 000000 000000 000000 000000\n0000000 17791 17996   258     1     0     0     0     0\n0000000 177   E   L   F 002 001 001  \\0  \\0  \\0  \\0  \\0  \\0  \\0  \\0  \\0\n0000000  042577  043114  000402  000001  000000  000000  000000  000000';
    const input = `Room 12 - 206 555-0147\nApt 3 312 867-5309\n1042 - 206 555 0147\n42 - 06 12 34 56 78 100\n${dump}`;
    assert.equal((await run({ input, redact: true })).text, `Room 12 - [PHONE]\nApt 3 [PHONE]\n1042 - [PHONE]\n42 - [PHONE]\n${dump}`);
    assert.equal((await run({ input }, 'text-redactor')).text, `Room 12 - [phone]\nApt 3 [phone]\n1042 - [phone]\n42 - [phone]\n${dump}`);
    const { text } = await run({ input: '1042 - 312 867-5309\n54321 - 206 555-0982 - 100\n1042 312-867-5309' }, 'extract-phone-numbers');
    assert.deepEqual(text.trim().split('\n'), ['312 867-5309', '206 555-0982', '312-867-5309']);
  }, { plainHttp: true }),
  check('extract-phone-numbers', 'leaves a year out of an international number', async (run) => {
    const { text } = await run({ input: '+34 612 345 678 2024\n+33 6 12 34 56 78 75001 Paris' });
    assert.deepEqual(text.trim().split('\n'), ['+34 612 345 678', '+33 6 12 34 56 78']);
  }),
  check('text-redactor', 'hides two numbers with a hyphen between spaces, and an address behind a C++ string', async (run) => {
    assert.equal((await run({ input: 'contact 011 1234-4196 - 912 366 177\nu8"hello\\nann@x.com"\n00000010  00 01 02 03 04 05 06 07  08 09 10 11 12 13 14 15  |................|\n512 762 0171 4621191' })).text,
      'contact [phone] - [phone]\nu8"hello\\n[email]"\n00000010  00 01 02 03 04 05 06 07  08 09 10 11 12 13 14 15  |................|\n[phone]');
  }),
  check('extract-emails', 'separates joined addresses and keeps the domain of a login through another computer', async (run) => {
    const { text } = await run({ input: 'bob@example.org-first.last@x.org\nssh user@db.example.com@bastion' });
    assert.deepEqual(text.trim().split('\n'), ['bob@example.org', 'first.last@x.org', 'user@db.example.com']);
    assert.equal((await run({ input: 'ssh user@db.example.com@bastion' }, 'text-redactor')).text, 'ssh [email]@bastion');
  }),
  check('aes-cipher', 'says that CBC cannot check the key', async (run) => {
    const key = '000102030405060708090a0b0c0d0e0f', { text } = await run({ mode: 'Encrypt CBC', key, input: 'Meet me' });
    const opened = await run({ mode: 'Decrypt CBC', key, iv: text.match(/IV \(hex\): (\S+)/)[1], input: text.trim().split(/\s+/).at(-1) });
    assert.equal(opened.text, 'Meet me');
    assert.match(opened.content, /AES-CBC cannot tell whether the key and IV are right/);
  }, { plainHttp: true }),
  check('secret-scanner', 'finds tokens in a database inside a ZIP and says that the file was scanned partly', async (run) => {
    const path = join(folder, 'app.db'), part = (value) => Buffer.from(value).toString('base64url');
    const jwt = [part('{"alg":"HS256","typ":"JWT"}'), part(JSON.stringify({ sub: '1234567890', name: 'Ada Lovelace', email: 'ada@example.org', iat: 17e8, exp: 18e8, scope: 'read write admin' })), part('0123456789abcdef0123456789abcdef')].join('.');
    execFileSync('sqlite3', [path, `create table settings(name text, value text); insert into settings values('github','ghp_abcdefghijklmnopqrstuvwxyz0123456789'),('${'a3'.repeat(32)}','ghp_zyxwvutsrqponmlkjihgfedcba9876543210'),('session','${jwt}');`]);
    const { table, stats, content } = await run({ mode: 'ZIP archive', files: file('db.zip', await zip({ 'app.db': readFileSync(path) })) });
    assert.deepEqual(table.map((row) => row.slice(0, 2)), [['JWT', 'app.db'], ['GitHub token', 'app.db'], ['GitHub token', 'app.db'], ['Partly scanned', 'app.db']]);
    assert.equal(stats['Partly scanned'], '1');
    assert.match(content, /1 file was not scanned completely/);
    // A token in a text stays hidden whole when one of its parts is very long.
    assert.equal((await run({ mode: 'Text', input: `t eyJhbGciOiJIUzI1NiJ9.${'aB3dE_7k'.repeat(7500)}.${'aB3dE_7k'.repeat(6)} end` })).text, 't [REDACTED JWT] end');
  }),
  check('cert-expiry-report', 'shows a sample that ended, one that ends soon and one that stays valid', async (run) => {
    const { stats, table } = await run({});
    assert.deepEqual([stats.Expired, stats['Expiring within 30 days']], ['1', '1']);
    assert.deepEqual(table.map((row) => row[3]), ['Expired', 'Expiring soon', 'Valid']);
    for (const tool of ['cert-inspector', 'cert-chain-sorter']) assert.match((await run({}, tool)).content, /2049-12-31/);
  }),
];
