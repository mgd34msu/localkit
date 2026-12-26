import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { appendFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { availableParallelism, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { imageInputs } from './verification/images.mjs';
import { mediaInputs } from './verification/media.mjs';
import { downloadInputs } from './verification/downloads.mjs';
import { screenInputs } from './verification/on-screen.mjs';
import { makeFixtures, encryptedSample, fixturePassphrase } from './verification/fixtures.mjs';
import { sampleProblem } from './verification/samples.mjs';
import { openPort } from './verification/devices.mjs';
import { engine, onDevice } from './verification/other-browsers.mjs';
import { browserPath, missingPrograms, serverProblem, testServer } from './verification/target.mjs';
import { slower } from './verification/browser.mjs';
import { readOptions, schedule, serveJobs, takePart } from './verification/schedule.mjs';

const help = `Runs every tool of a running LocalKit in a browser and compares the results with exact expected ones.

  npm start                                       in another terminal
  npm run verify                                  every tool
  npm run verify -- json-formatter pdf studios    only these tools and categories
  npm run verify -- --self-test                   also spoils every result and expects each check to notice it

  --jobs N                tools checked at the same time, default half of the processor cores, 2 to 10
  --part N/M              one of M parts, such as 2/6, for several computers. All parts together have every tool once.
  --list                  only name the tools
  --timeout SECONDS       how long a tool may take before it is reported and the run goes on without it,
                          default 120, for widgets, Studios, audio and video 240, for LaTeX and DuckDB 300
  LOCALKIT_TEST_ORIGIN    address of the server, default http://127.0.0.1:8318. It may contain a user name and
                          password, as in https://me:secret@192.168.1.5:8443. Self-signed certificates are accepted.
  LOCALKIT_TEST_PASSWORD  the server's password, when it is not part of the address
  LOCALKIT_TEST_CHROMIUM  browser to use, default Playwright's own or an installed Chromium or Chrome
  LOCALKIT_TEST_PLAIN_HTTP  1: every page is opened as other devices of a network open it, without HTTPS. In Safari
                          and WebKit, lan.test must be a name of this computer.
  LOCALKIT_TEST_SLOWER    how many times longer than usual the run waits, for a slow computer or browser
  LOCALKIT_TEST_RESULTS   folder for samples, exported files and results.json. Without it a temporary folder is used,
                          and after a run without failures only results.json stays there.

It needs Chromium, ImageMagick, FFmpeg, QPDF, Poppler, OpenSSH, OpenSSL, GnuPG and tar on this computer.
Exit code 0: no tool failed. 1: a tool failed. 2: the run could not start.
Tools without an exact expected result count as "loads only" and are listed at the end. So are tools with a
wrong result whose fault is already known (scripts/verification/open-faults.mjs).`;

const root = fileURLToPath(new URL('../', import.meta.url));
// The run starts this file again for every browser that works side by side.
const job = process.env.LOCALKIT_VERIFY_JOB && process.send ? JSON.parse(process.env.LOCALKIT_VERIFY_JOB) : null;
const fixture = job && join(job.output, 'fixtures');
const catalog = [
  ...JSON.parse(await readFile(join(root, 'src/reference-catalog.json'))),
  ...JSON.parse(await readFile(join(root, 'src/catalog-additions.json'))),
];
// A wrong option is refused before all tools are loaded.
let options;
if (!job)
  try {
    options = readArguments(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
const definitions = {};
for (const file of await readdir(join(root, 'src/tools'))) {
  if (!file.endsWith('.js') || file.endsWith('-worker.js') || file === 'schema.js') continue;
  Object.assign(definitions, (await import(join(root, 'src/tools', file))).tools);
}
{
  const catalogIds = new Set(catalog.map((entry) => entry[0]));
  for (const id of Object.keys(definitions)) assert.ok(catalogIds.has(id), 'Definition missing from catalog: ' + id);
  for (const [id] of catalog) assert.ok(definitions[id], 'Catalog entry without definition: ' + id);
}
const secret = fixturePassphrase;
const jwtSecret = 'LocalKit verification secret for JWT fixtures';
const jwtData =
  Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url') +
  '.' +
  Buffer.from('{"sub":"fixture","exp":2147483647}').toString('base64url');
const token = jwtData + '.' + createHmac('sha256', jwtSecret).update(jwtData).digest('base64url');
const plain = encryptedSample;
const encryptedText = job ? (await readFile(join(fixture, 'encrypted.txt.lkit'))).toString('base64') : '';
const csv = 'Name,City,Score\nAda Lovelace,London,8\nLin Chen,Oslo,12\nLin Chen,Oslo,12\nMo Bell,,4';
const tsv = 'Name\tScore\nAda\t8\nLin\t12';
const json = '[{"name":"Ada","score":8},{"name":"Lin","score":12}]';
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="red"/></svg>';
const prose =
  '  Blue sky today.  \n\nBlue sky today. Visit https://example.test/path or email demo@example.test.\nAsk @fixture on #LocalKit. Dial +1 202-555-0123.';
const markdown = '# Local title\n\n## Subheading\n\n[Example](https://example.test/) and **bold**.';
const html = '<section><h1>Local title</h1><p>Test <strong>body</strong>.</p></section>';
const jsonObject = '{"items":[{"name":"Ada"},{"name":"Lin"}],"n":4}';
const defaults = {
  'image-compare': { other: 'chart2.png' },
  'image-resize': { resizeMode: 'Percentage', scale: 50 },
  'remove-metadata': { files: ['metadata.jpg', 'metadata.png', 'metadata.webp'] },
  'exif-remover': { files: ['metadata.png'] },
  'pdf-compare': { other: 'sample.pdf', mode: 'Difference' },
  'pdf-form-inspector': { files: 'sample-form.pdf' },
  'archive-converter': { files: 'archive.zip' },
  'jpg-to-png': { files: 'chart.jpg' },
  'jpg-to-webp': { files: 'chart.jpg' },
  'webp-to-jpg': { files: 'chart.webp' },
  'webp-to-png': { files: 'chart.webp' },
  'avif-to-jpg': { files: 'chart.avif' },
  'avif-to-png': { files: 'chart.avif' },
  'bmp-to-png': { files: 'chart.bmp' },
  'gif-to-png': { files: 'animation.gif' },
  'gif-frames': { files: 'animation.gif' },
  'svg-to-png': { files: 'vector.svg' },
  'color-extractor': { count: 4 },
  'image-palette': { count: 4 },
  'circle-crop': { width: 90 },
  'photo-editor': {
    files: 'chart.png',
    layers: ['chart2.png'],
    brightness: 110,
    shape: 'Rectangle',
    caption: 'Fixture photo',
  },
  'image-watermark': { caption: 'LocalKit' },
  'image-redact': { x: 8, y: 10, width: 30, height: 30 },
  'image-pixelate': { x: 8, y: 10, width: 30, height: 30 },
  'batch-rename': { find: 'alpha', replace: 'result' },
  'duplicate-files': { files: ['alpha.txt', 'matching.txt', 'chart.png'] },
  'file-compare': { files: 'alpha.txt', other: 'chart.png' },
  'folder-inspector': { files: 'folder' },
  'file-type-detector': { files: 'chart.png' },
  'font-inspector': { files: 'font.ttf' },
  'zip-tool': { files: 'archive.zip' },
  'zip-browser': { files: 'archive.zip' },
  'pdf-delete-pages': { pages: '2' },
  'pdf-extract': { pages: '3,1' },
  'pdf-reorder': { pages: '3,1,2' },
  'pdf-organizer': { pages: '3,1' },
  'pdf-sign': { label: 'Fixture Signer' },
  'pdf-header-footer': { header: 'Header fixture', footer: 'Footer fixture' },
  'pdf-redact': { pages: '1', x: 35, y: 24, width: 170, height: 40 },
  'pdf-unlock': { files: 'protected.pdf', password: 'fixture-pass' },
  'pdf-change-password': { files: 'protected.pdf', password: 'fixture-pass', newKey: 'new-fixture-pass' },
  'pdf-protect': { newKey: 'new-fixture-pass' },
  'pdf-restrict': { owner: 'owner-fixture-pass' },
  'text-to-pdf': { input: 'Plain fixture text.' },
  'markdown-to-pdf': { input: markdown },
  'html-to-pdf': { input: html },
  'docx-to-pdf': { files: 'word.docx' },
  'pptx-to-pdf': { files: 'slides.pptx' },
  'csv-split-column': { column: 'Name' },
  'csv-merge-columns': { columns: 'Name,City' },
  'tsv-to-csv': { input: tsv },
  'csv-chart': { column: 'Score', label: 'Name' },
  'csv-sort-filter': { sort: 'Score', filter: 'Lin' },
  'json-schema': { input: jsonObject, schema: '{"type":"object","required":["items"]}' },
  'json-unflatten': { input: '{"a.b":1,"list.0":"x","list.1":"y"}' },
  'json-unescape': { input: '"hello\\nworld"' },
  'json-path': { input: json, path: '$[?@.score > 8].name' },
  'json-studio': { input: jsonObject, query: '$.items[0].name' },
  'json-diff': { before: '{"name":"Ada","score":5}', after: '{ "score": 5, "name": "Ada" }' },
  'regex-tester': { input: 'sample 42, sample 185' },
  'password-strength': { password: 'Tr0ub4dor&3xample!' },
  'aes-cipher': { key: '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f' },
  'base64-file-converter': { mode: 'Base64 to File', input: 'aGVsbG8=', fileName: 'hello.txt' },
  'regex-splitter': { input: 'item1, item2, 32' },
  'regex-match-extractor': { input: 'Number 123.' },
  'base64-decode': { input: Buffer.from(plain).toString('base64') },
  'hex-decoder': { input: '48 65 6c 6c 6f' },
  'url-decoder': { input: '%E2%9C%93%20Hello+World' },
  'html-decode': { input: '&lt;b&gt; local &amp; good &lt;/b&gt;' },
  'html-entities': { input: '<p>a & b</p>' },
  'query-string-builder': { input: 'search=blue sky\npage=2' },
  'timestamp-converter': { value: '1704067200' },
  'unix-timestamp': { value: '1704067200' },
  'iso-8601-formatter': { value: '1704067200' },
  'sql-formatter': { input: 'select name from accounts where id=1' },
  'sql-minifier': { input: 'SELECT *\nFROM records\n WHERE id = 1;' },
  'yaml-formatter': { input: 'a:\n  - 1\n  - 2' },
  'yaml-json': { input: 'a: 2' },
  'xml-formatter': { input: '<root><item>1</item></root>' },
  'xml-validator': { input: '<root><item>1</item></root>' },
  'semver-parser': { input: '2.4.1-alpha.2+test' },
  'github-url-parser': { url: 'https://github.com/example/fixture/blob/main/readme.md' },
  'curl-converter': { input: 'curl https://example.test/data' },
  'git-branch-name': { title: 'Fixture: Hello World!' },
  'conventional-commit': { subject: 'Add a fixture' },
  'ascii-table': { input: 'name,score\nAda,8' },
  'sql-in-clause': { input: "one\ntwo\nO'Reilly" },
  'html-formatter': { input: html },
  'html-minifier': { input: html + '\n<!-- extra -->' },
  'css-formatter': { input: 'main{color:red;margin:0}' },
  'css-minifier': { input: 'main { color: red; margin: 0; }' },
  'code-to-image': { source: 'const fixture = 42;' },
  'html-to-markdown': { input: html },
  'strip-html-tags': { input: html },
  'markdown-toc': { input: markdown },
  'markdown-link-extractor': { input: markdown },
  'markdown-formatter': { input: markdown },
  'find-replace': { input: 'one two one', find: 'one', replace: 'blue' },
  'smart-quotes': { input: '“Hello” and ‘goodbye’.' },
  'fancy-to-plain-text': { input: '𝐀𝐥𝐩𝐡𝐚' },
  'qr-generator': { input: 'https://example.test/item' },
  'wifi-qr': { ssid: 'Fixture LAN', pass: 'only-test-password' },
  'vcard-qr': { name: 'Ada Tester', email: 'ada@example.test' },
  'qr-scanner': { files: 'qrcode.png' },
  'jwt-generator': { secret: jwtSecret },
  'jwt-decoder': { token, secret: jwtSecret },
  'jwt-inspect': { token, secret: jwtSecret },
  'file-hash': { files: 'alpha.txt' },
  'encrypt-file': { files: 'alpha.txt', secret },
  'file-vault': { secret },
  'decrypt-file': { files: 'encrypted.txt.lkit', secret },
  'encrypt-text': { input: plain, secret },
  'decrypt-text': { input: encryptedText, secret },
  'totp-generator': { secret: 'JBSWY3DPEHPK3PXP' },
  'openpgp-tool': { passphrase: secret },
  'hmac-signer': { secret: 'localkit-secret' },
  'text-redactor': { input: 'Fixture Subject contacted fixture@example.test.', names: 'Fixture Subject' },
  'thread-splitter': { input: prose, limit: 40 },
  'hashtag-formatter': { input: '#LocalKit localkit Other' },
  'video-to-gif': { duration: 1, width: 160 },
  'video-frames': { count: 2 },
  'video-thumbnails': { count: 2 },
  'video-resize': { w: 320, h: 180 },
  'audio-trimmer': { start: 0.25, duration: 0.75 },
  'video-trim': { start: 0.25, duration: 0.75 },
  'svg-tools': { input: svg },
  'svg-optimizer': { input: svg },
  'svg-inspector': { input: svg },
  'spreadsheet-studio': { files: 'spreadsheet.xlsx' },
  'sqlite-viewer': { files: 'sample.sqlite' },
  'parquet-viewer': { files: 'sample.parquet' },
  'epub-reader': { files: 'sample.epub' },
  'torrent-viewer': { files: 'sample.torrent' },
  'tar-browser': { files: 'sample.tar' },
  'iso-browser': { files: 'sample.iso' },
  'odt-studio': { files: 'sample.odt' },
  'rtf-converter': { files: 'sample.rtf' },
  'tiff-converter': { files: 'sample.tiff' },
  'lut-applier': { files: 'chart.png', lut: 'sample.cube' },
  'decompress-tool': { files: 'sample.txt.gz', mode: 'Decompress', format: 'gzip' },
  'sql-playground': { files: 'data.csv', query: 'SELECT * FROM data' },
  'duckdb-explorer': { files: 'data.csv', query: 'SELECT * FROM data' },
  'folder-size-report': { files: 'folder' },
  'subtitle-muxer': { files: 'film.mp4', subs: 'sample.srt' },
  'subtitle-burner': { files: 'film.mp4', subs: 'sample.srt' },
  'video-compare': { files: 'film.mp4', other: 'film.mp4' },
  'image-diff-heatmap': { files: 'chart.png', other: 'chart.png' },
  'pdf-insert-pages': { files: 'document.pdf', insert: 'second.pdf' },
  'pdf-stamp-overlay': { files: 'document.pdf', stamp: 'second.pdf' },
  'pdf-text-diff': { files: 'document.pdf', other: 'second.pdf' },
  'secret-scanner': { files: 'leaked-key.zip' },
  // Both of its file fields get a file, and the last one chosen decides on the mode.
  'tar-tool': { mode: 'Create' },
  'zip-doctor': { files: 'archive.zip' },
  'line-ending-converter': { files: 'alpha.txt' },
  'subtitle-extractor': { files: 'video-sub.mp4' },
  'compose-analyzer': { files: 'compose.yaml' },
  'extract-ips': { input: 'Server 192.168.1.20 and dns 8.8.8.8, v6 fe80::1' },
  'extract-hex-colors': { input: 'Brand #d3f578 and accent #7c5cff' },
  'extract-dates': { input: 'Released 2026-01-05, reviewed 12/03/2026' },
  'extract-uuids': { input: 'id 550e8400-e29b-41d4-a716-446655440000 end' },
  'extract-mac-addresses': { input: 'mac 00:11:22:33:44:55 here' },
};

const expected = {
  'image-resize': { file: /\.png$/, stats: { Dimensions: '192 × 128' } },
  'image-convert': { file: /\.png$/ },
  'image-dimensions': { stats: { Width: '384', Height: '256' } },
  'image-viewer': { stats: { Width: '384' } },
  'file-type-detector': { contains: 'image/png' },
  'file-hash': {
    text: createHash('sha256').update('Alpha fixture\n').digest('hex'),
  },
  'pdf-compare': { stats: { 'Original pages': '3', 'Compared pages': '3' } },
  'invoice-hours': { file: /timesheet-invoice\.pdf/, pages: 1, pdfText: /Billable work[\s\S]*2,000.00/ },
  'pdf-merge': { pages: 6 },
  'pdf-insert-pages': { pages: 6 },
  '7z-browser': { file: /inside\.txt$/, stats: { Files: '1' } },
  'sums-verifier': { stats: { Verified: '1' } },
  'epub-builder': { stats: { Chapters: '2' } },
  'cbz-reader': { stats: { Pages: '2' } },
  'cbz-creator': { stats: { Pages: '2' } },
  'archive-converter': { stats: { Entries: '2' } },
  'dicom-viewer': { stats: { Modality: 'CT' } },
  'stego-tool': { stats: { Bytes: '14' } },
  'sprite-sheet': { stats: { Frames: '2' } },
  'loudness-meter': { stats: { 'Integrated LUFS': '-21.8' } },
  'pii-scanner': { stats: { Matches: '5' } },
  'file-vault': { stats: { Files: '2' } },
  'shamir-secret-sharing': { stats: { Shares: '5', Threshold: '3' } },
  'iban-validator': { stats: { Valid: 'Yes', Country: 'DE' } },
  'math-evaluator': { stats: { Result: '32' } },
  'safelink-decoder': { stats: { 'Redirects unwrapped': '1' } },
  'password-strength': { stats: { Verdict: 'Weak' }, contains: 'swapped characters' },
  'token-generator': { stats: { Tokens: '10' } },
  'vigenere-cipher': { stats: { 'Key length': '3' } },
  'beaufort-cipher': { stats: { 'Key length': '3' } },
  'affine-cipher': { stats: { Mode: 'Encode' } },
  'playfair-cipher': { stats: { Pairs: '6' } },
  'rc4-cipher': { stats: { 'Ciphertext bytes': '14' } },
  'xor-cipher': { stats: { 'Key bytes': '3' } },
  'legacy-hashes': { stats: { Algorithm: 'FNV-1a 32-bit' } },
  'pdf-attach-files': { file: /\.pdf$/, stats: { Pages: '3' } },
  'pdf-scale-pages': { file: /\.pdf$/, stats: { Pages: '3' } },
  'pdf-split-bookmarks': { file: /\.zip$/, stats: { Parts: '3' } },
  'pdf-color-adjust': { file: /\.pdf$/, stats: { Pages: '3' } },
  'psd-info': { contains: 'TopBlue — 20×20 at 10,10 · opacity 50%', stats: { Layers: '2', 'Stored composite': 'No' } },
  'psd-to-png': { file: /\.png$/, stats: { Layers: '2', 'Stored composite': 'No' } },
  'url-status-batch': { stats: { URLs: '3', Reachable: '2' } },
  'encoding-detector': { stats: { Encoding: 'UTF-8' } },
  'pdf-stamp-overlay': { pages: 3 },
  'sql-playground': { contains: 'Ada' },
  'pdf-extract': { pages: 2, pdfText: /Last visible page.*My test record/s },
  'pdf-delete-pages': { pages: 2 },
  'pdf-duplicate': { pages: 6 },
  'pdf-organizer': { pages: 2 },
  'pdf-interleave': { pages: 6 },
  'pdf-delete-blank': { pages: 2 },
  'pdf-redact': { pages: 3, pdfText: /^(?![\s\S]*My test record)[\s\S]*Last visible page/ },
  'pdf-booklet': { pages: 2 },
  'pdf-to-webp': { file: /\.webp$/ },
  'pdf-to-jpg': { file: /\.jpg$/ },
  'pdf-attachments': { file: /note\.txt/ },
  'pdf-images': { file: /\.png/ },
  'latex-editor': { file: /\.pdf$/, pages: 1 },
  'csv-duplicates': { stats: { 'Duplicate rows': '1' } },
  'tsv-to-csv': { text: 'Name,Score\nAda,8\nLin,12' },
  'json-path': { text: '[\n  "Lin"\n]' },
  'json-unescape': { text: 'hello\nworld' },
  'json-validator': { contains: 'Valid JSON' },
  'json-schema': { contains: 'Valid against schema' },
  'base64-decode': { text: plain },
  'hex-decoder': { text: 'Hello' },
  'url-decoder': { text: '✓ Hello World' },
  'html-decode': { text: '<b> local & good </b>' },
  'html-entities': { text: '&lt;p&gt;a &amp; b&lt;/p&gt;' },
  'query-string-builder': { text: 'search=blue+sky&page=2' },
  'ip-range-to-cidr': { text: /192\.168\./ },
  'time-calculator': { contains: '01:37:30' },
  'duration-calculator': { contains: '00:52:30' },
  'semver-parser': { contains: 'alpha.2' },
  'json-minifier': { text: json },
  'yaml-json': { contains: '"a": 2' },
  'xml-validator': { contains: 'Valid XML' },
  'find-replace': { text: 'blue two blue' },
  'smart-quotes': { text: '"Hello" and \'goodbye\'.' },
  'fancy-to-plain-text': { text: 'Alpha' },
  'extract-emails': { text: 'demo@example.test' },
  'extract-mentions': { text: '@fixture' },
  'extract-hashtags': { text: '#LocalKit' },
  'extract-urls': { text: 'https://example.test/path' },
  'svg-to-png': { file: /\.png$/ },
  'decrypt-text': { text: plain },
  'decrypt-file': { file: /encrypted\.txt$/, bytes: Buffer.from(plain) },
  'qr-scanner': { text: 'https://example.test' },
  'http-client': { text: 'answer to GET', stats: { Status: '200 OK' } },
};

function optionsFor(id, tool) {
  const options = {};
  for (const field of tool.fields) {
    if (field.type === 'files') {
      if (
        field.id === 'folder' ||
        ['layers', 'overlay'].includes(field.id) ||
        ['latex-editor', 'base64'].includes(id)
      )
        continue;
      const accept = field.accept;
      if (
        /\.csv|\.jsonl?|\.html|\.markdown|\btext\/plain/.test(accept) &&
        tool.fields.some((item) => item.id === 'input')
      )
        continue;
      if (accept.includes('.svg') && tool.fields.some((item) => item.id === 'input')) continue;
      const names = accept.includes('application/pdf')
        ? ['document.pdf', 'second.pdf']
        : accept.includes('video/')
          ? ['film.mp4']
          : accept.includes('audio/')
            ? ['sound.wav', 'tone.wav']
            : accept.includes('.psd')
              ? ['sample.psd']
            : accept.includes('image/')
              ? ['chart.png', 'chart2.png']
              : accept.includes('.xlsx')
                ? ['spreadsheet.xlsx']
                : accept.includes('.sqlite') || accept.includes('.db')
                  ? ['sample.sqlite']
                  : accept.includes('.parquet')
                    ? ['sample.parquet']
                    : accept.includes('.epub')
                      ? ['sample.epub']
                      : accept.includes('.torrent')
                        ? ['sample.torrent']
                        : accept.includes('.tiff')
                          ? ['sample.tiff']
                          : accept.includes('.cube')
                            ? ['sample.cube']
                            : accept.includes('.7z')
                              ? ['sample.7z']
                            : accept.includes('.tar')
                              ? ['sample.tar']
                              : accept.includes('.iso')
                                ? ['sample.iso']
                                : accept.includes('.odt')
                                  ? ['sample.odt']
                                  : accept.includes('.rtf')
                                    ? ['sample.rtf']
                                    : accept.includes('.yaml') || accept.includes('.yml')
                                      ? ['sample.yaml']
                                      : accept.includes('.toml')
                                        ? ['sample.toml']
                                        : accept.includes('.gpx')
                                          ? ['sample.gpx']
                                          : accept.includes('.ics')
                                            ? ['sample.ics']
                                            : accept.includes('.srt')
                                              ? ['sample.srt']
                                              : accept.includes('.ico')
                                                ? ['icon.ico']
                                                : accept.includes('.pem')
                                                  ? ['sample.pem']
                                                  : accept.includes('.msgpack')
                                                    ? ['sample.msgpack']
                                                    : accept.includes('.cbor')
                                                      ? ['sample.cbor']
                                                      : accept.includes('.eml')
                                                        ? ['sample.eml']
                                                        : accept.includes('.mbox')
                                                          ? ['sample.mbox']
                                                            : accept.includes('.sha256')
                                                        ? ['sample.sha256']
                                                            : accept.includes('.cbz')
                                                        ? ['sample.cbz']
                                                            : accept.includes('.avro')
                                                        ? ['sample.avro']
                                                            : accept.includes('.bson')
                                                        ? ['sample.bson']
                                                            : accept.includes('.dcm')
                                                        ? ['sample.dcm']
                                                            : accept.includes('.wasm')
                                                        ? ['sample.wasm']
                                                            : accept.includes('.csv')
                                                        ? ['data.csv']
                                      : accept.includes('.gz')
                                        ? ['sample.txt.gz']
                                        : ['alpha.txt', 'chart.png'];
      options[field.id] = field.multiple ? names : names[0];
    }
    if (field.id === 'input' && !field.value) {
      options.input =
        tool.fields.some((f) => f.accept?.includes('.csv')) || id === 'ascii-table'
          ? csv
          : tool.fields.some((f) => f.accept?.includes('.json'))
            ? json
            : ['statistics-calculator', 'standard-deviation', 'percentile-calculator'].includes(id)
              ? '2 4 8 10'
              : prose;
    }
    if (field.id === 'caption' && !field.value) options.caption = 'Sample caption';
    if (field.id === 'before' && !field.value) options.before = 'alpha\nold line';
    if (field.id === 'after' && !field.value) options.after = 'alpha\nnew line';
    if (field.id === 'url' && !field.value)
      options.url = 'https://example.test/path?original=a&utm_source=fixture#fragment';
  }
  if (id === 'http-client') options.url = job.localServer.origin + '/open';
  if (id === 'url-status-batch') options.urls = `${job.origin}/healthz\n${job.localServer.origin}/\n${job.localServer.closed}/`;
  return {
    ...options,
    ...defaults[id],
    ...(['markdown-editor', 'markdown-preview', 'markdown-to-html'].includes(id) ? { input: markdown } : {}),
    ...screenInputs[id],
    ...imageInputs[id],
    ...mediaInputs[id],
    ...downloadInputs[id],
  };
}

// Tools that take long start first, so that no browser is left with several of them at the end.
const slowest = ['latex-editor', 'duckdb-explorer', 'self-signed-certificate', 'csr-generator', 'rsa-key-generator'];
const order = ['studios', 'media', 'pdf', 'images'];
const mediaTools = new Set(catalog.filter(([, , category]) => category === 'media').map(([id]) => id));
const rank = ([id, , category]) =>
  slowest.includes(id) ? -1 : order.includes(category) ? order.indexOf(category) : order.length;
// About how many seconds a tool takes, for an even split into parts
const seconds = { studios: 7, media: 3, pdf: 1.2, images: 1.2, social: 1.4, utilities: 0.9, design: 0.7, business: 0.6, security: 0.6 };
const cost = ([id, , category]) => (slowest.includes(id) ? 7 : seconds[category] ?? 0.4);

function closestId(word) {
  const pairs = (text) => new Set(Array.from({ length: text.length - 1 }, (_, i) => text.slice(i, i + 2)));
  const wanted = pairs(word);
  const [score, id] = catalog
    .map(([id]) => {
      const own = pairs(id);
      return [(2 * [...own].filter((pair) => wanted.has(pair)).length) / (own.size + wanted.size), id];
    })
    .reduce((best, entry) => (entry[0] > best[0] ? entry : best));
  return score > 0.5 ? id : undefined;
}

function readArguments(words) {
  const options = {
    jobs: Math.min(10, Math.max(2, Math.round(availableParallelism() / 2))),
    ...readOptions(words.map((word) => (word === '-h' ? '--help' : word)), {
      flags: ['help', 'self-test', 'list'],
      numbers: ['jobs', 'timeout'],
      hint: '"npm run verify -- --help" lists the options.',
    }),
    ...(engine === 'safari' && { jobs: 1 }), // safaridriver has one session
  };
  const known = new Set(catalog.flatMap(([id, , category]) => [id, category]));
  const unknown = options.names.filter((name) => !known.has(name));
  if (unknown.length) {
    const hint = (name) => (closestId(name) ? `${name} (did you mean ${closestId(name)}?)` : name);
    throw new Error('No tool or category is called ' + unknown.map(hint).join(', ') + '.');
  }
  return options;
}

// Two addresses for tools that ask other servers: one that answers and lets pages read only /open, one that is closed.
async function startLocalServer() {
  const listen = (server) =>
    new Promise((resolve, reject) =>
      server.once('error', reject).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)),
    );
  const server = createServer((request, response) => {
    const open = request.url === '/open' ? { 'Access-Control-Allow-Origin': '*' } : {};
    response.writeHead(200, { 'Content-Type': 'text/plain', ...open }).end('answer to ' + request.method);
  });
  const unused = createServer();
  const [origin, closed] = [await listen(server), await listen(unused)];
  await new Promise((resolve) => unused.close(resolve));
  return {
    origin,
    closed,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

async function verifyAll() {
  if (options.help) return console.log(help);
  const wanted = new Set(options.names);
  let selected = catalog
    .filter(([id, , category]) => !wanted.size || wanted.has(id) || wanted.has(category))
    .sort((a, b) => rank(a) - rank(b));
  if (options.part) selected = takePart(selected, options.part, cost);
  if (options.list) return console.log(selected.map(([id]) => id).join('\n'));
  if (!selected.length) return console.log(`Part ${options.part.part}/${options.part.parts} has no tools, because there are fewer tools than parts.`);
  const target = testServer();
  if (!engine) await browserPath();
  const missing = missingPrograms();
  if (missing.length) throw new Error(`Missing on this computer: ${missing.join(', ')}. The checks compare results with these programs.`);
  const problem = await serverProblem(target);
  if (problem) throw new Error(problem);

  const temporary = !process.env.LOCALKIT_TEST_RESULTS;
  let output = process.env.LOCALKIT_TEST_RESULTS;
  const discard = () => temporary && rmSync(output, { recursive: true, force: true });
  // Ready before the folder is there. What a signal does changes once the first tool can start.
  let stop = () => {
    console.log('Stopped while the sample files were made.');
    if (output) discard();
    process.exit(1);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop());
  output ||= mkdtempSync(join(tmpdir(), 'localkit-verification-'));
  const report = join(output, 'results.json');
  const partial = join(output, 'results.ndjson');
  try {
    await mkdir(output, { recursive: true });
    await makeFixtures(join(output, 'fixtures'));
    await writeFile(partial, '');
  } catch (error) {
    // A signal that also ended the program at work comes first.
    await new Promise((resolve) => setTimeout(resolve, 50));
    discard();
    throw new Error(sampleProblem(error));
  }
  const localServer = await startLocalServer().catch((error) => {
    discard();
    throw error;
  });
  if (onDevice) openPort(engine, new URL(localServer.origin).port);

  const results = [];
  const repeated = new Set();
  const run = schedule({
    script: fileURLToPath(import.meta.url),
    env: {
      ...process.env,
      LOCALKIT_VERIFY_JOB: JSON.stringify({
        ...target,
        output,
        selfTest: options['self-test'],
        localServer: { origin: localServer.origin, closed: localServer.closed },
      }),
    },
    jobs: selected.map(([id]) => id),
    copies: options.jobs,
    limit: (id) =>
      1000 *
      slower *
      // The self-test compares each result many times.
      (options['self-test'] ? 6 : 1) *
      (options.timeout ?? (['latex-editor', 'duckdb-explorer'].includes(id) ? 300 : definitions[id].run && !mediaTools.has(id) ? 120 : 240)),
    lost: (id, error) => ({ id, category: catalog.find((row) => row[0] === id)[2], status: 'fail', error, external: [] }),
    last: '',
    onFewer: (problem) => console.log('The run goes on with one browser less. ' + problem),
    // An error that came after the result of a tool
    async onNote({ id, error }) {
      const earlier = results.find((result) => result.id === id);
      if (!earlier || earlier.status === 'fail') return;
      console.log('FAIL', id, error);
      Object.assign(earlier, { status: 'fail', error, fault: undefined, fixed: undefined });
      await appendFile(partial, JSON.stringify(earlier) + '\n');
    },
    async onResult({ ended, renew, ...row }) {
      if (ended && !repeated.has(row.id)) {
        repeated.add(row.id);
        console.log(`The browser ended during ${row.id}, so it is repeated.`);
        return 'again';
      }
      if (ended) row.error = 'The browser ended during this tool, twice. ' + row.error;
      results.push(row);
      if (row.external.length && row.status !== 'fail')
        Object.assign(row, { status: 'fail', error: 'Sent a request to ' + row.external.join(', '), fault: undefined, fixed: undefined });
      if (row.status === 'fail') console.log('FAIL', row.id, row.error, (row.visible || '').slice(0, 125));
      // Before the file is written, because other results arrive in the meantime.
      if (results.length % 50 === 0 && results.length < selected.length)
        console.log(`Progress ${results.length} / ${selected.length}, ${results.filter((row) => row.status === 'fail').length} failed`);
      await appendFile(partial, JSON.stringify(row) + '\n');
    },
  });
  let stopped = false;
  stop = () => {
    if (stopped) return;
    stopped = true;
    console.log(`Stopped after ${results.length} of ${selected.length} tools. Still running: ${run.running().join(', ') || 'none'}`);
    run.stop();
  };
  // The reader of the output is gone, as in "npm run verify | head".
  process.stdout.on('error', () => run.stop());
  let broken;
  try {
    await run.done;
  } catch (error) {
    broken = error;
    await run.stop();
  }
  localServer.close();
  if (temporary && !results.length) {
    discard();
    if (broken) throw broken;
    process.exitCode = 1;
    return;
  }
  const rows = catalog.flatMap(([id]) => results.filter((row) => row.id === id));
  const idsWith = (status) => rows.filter((row) => row.status === status).map((row) => row.id);
  const failures = idsWith('fail');
  const loadsOnly = idsWith('loads only');
  const known = idsWith('known fault');
  const fixed = rows.filter((row) => row.fixed).map((row) => row.id);
  await writeFile(report, JSON.stringify({ results: rows, external: [...new Set(rows.flatMap((row) => row.external))] }, null, 2));
  await rm(partial, { force: true });
  const complete = !broken && rows.length === selected.length;
  // The samples and files of a run with failures stay for a closer look.
  if (temporary && !failures.length)
    for (const name of await readdir(output))
      if (join(output, name) !== report) await rm(join(output, name), { recursive: true, force: true });

  if (options['self-test']) {
    const unchecked = rows.filter((row) => row.unchecked?.length);
    if (unchecked.length)
      console.log(`Checked in part, ${unchecked.length} tools: ` + unchecked.map((row) => `${row.id} (not ${row.unchecked.join(', ')})`).join(', '));
  }
  if (loadsOnly.length) console.log(`Loads only, no exact result to compare with, ${loadsOnly.length} tools: ${loadsOnly.join(', ')}`);
  if (known.length) console.log(`Wrong result, fault already known, ${known.length} tools: ${rows.filter((row) => row.fault).map((row) => `${row.id} (${row.fault})`).join(', ')}`);
  if (fixed.length) console.log(`Right result now, remove from scripts/verification/open-faults.mjs: ${fixed.join(', ')}`);
  if (failures.length) console.log(`Failed, ${failures.length} tools: ${failures.join(', ')}`);
  const passed = rows.length - failures.length - loadsOnly.length - known.length;
  console.log(`${rows.length} tools checked: ${passed} ${options['self-test'] ? 'notice wrong results' : 'gave the exact result'}, ${loadsOnly.length} load only, ${known.length} with a known fault, ${failures.length} failed`);
  console.log('Report: ' + report);
  if (broken) throw broken;
  if (!complete || failures.length) process.exitCode = 1;
}

if (job) {
  // The library that reads PDF files writes a line for everything that is odd in a spoilt one.
  if (job.selfTest) console.warn = () => {};
  await serveJobs(async () => {
    const { toolRunner } = await import('./verification/run-tool.mjs');
    return toolRunner({ ...job, fixture, definitions, catalog, valuesFor: optionsFor, expected });
  });
} else
  try {
    await verifyAll();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
