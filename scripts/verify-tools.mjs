import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { readFile, readdir, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PDFDocument } from 'pdf-lib';
import { ZipReader, Uint8ArrayReader } from '@zip.js/zip.js';

import { imageInputs, verifyImages } from './verification/images.mjs';
import { mediaInputs, verifyMedia } from './verification/media.mjs';
import { downloadInputs, verifyDownloads } from './verification/downloads.mjs';
import { screenInputs, verifyScreen } from './verification/on-screen.mjs';
import { makeFixtures, toolCommand, encryptedSample, fixturePassphrase } from './verification/fixtures.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = new URL(process.env.LOCALKIT_TEST_ORIGIN || 'http://127.0.0.1:8080').origin;
const widgetOrigin = new URL(
  process.env.LOCALKIT_TEST_WIDGET_ORIGIN || origin.replace(/^http:\/\/[^:]+/, 'http://127.0.0.1'),
).origin;
const output = process.env.LOCALKIT_TEST_RESULTS || (await mkdtemp(join(tmpdir(), 'localkit-verification-')));
const fixture = join(output, 'fixtures');
const interest = new Set(process.argv.slice(2));
const catalog = [
  ...JSON.parse(await readFile(join(root, 'src/reference-catalog.json'))),
  ...JSON.parse(await readFile(join(root, 'src/catalog-additions.json'))),
];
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
const encryptedText = await makeFixtures(fixture);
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
  'base64-file-converter': { mode: 'Base64 to File', input: 'aGVsbG8=', fileName: 'hello.txt' },
  'regex-splitter': { input: 'item1, item2, 32' },
  'regex-match-extractor': { input: 'Number 123.' },
  'base64-decode': { input: Buffer.from(plain).toString('base64') },
  'hex-decoder': { input: '48 65 6c 6c 6f' },
  'url-decoder': { input: '%E2%9C%93%20Hello+World' },
  'html-decode': { input: '&lt;b&gt; local &amp; good &lt;/b&gt;' },
  'html-entities': { input: '<p>a & b</p>' },
  'query-string-builder': { input: 'search=blue sky\npage=2' },
  'query-string-parser': { input: 'search=blue+sky&page=2' },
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
  'random-picker': { input: 'Alpha\nBeta\nGamma' },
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
  'subtitle-muxer': { files: 'video.mp4', subs: 'sample.srt' },
  'subtitle-burner': { files: 'video.mp4', subs: 'sample.srt' },
  'video-compare': { files: 'video.mp4', other: 'video.mp4' },
  'image-diff-heatmap': { files: 'chart.png', other: 'chart.png' },
  'pdf-insert-pages': { files: 'document.pdf', insert: 'sample.pdf' },
  'pdf-stamp-overlay': { files: 'document.pdf', stamp: 'sample.pdf' },
  'pdf-text-diff': { files: 'document.pdf', other: 'sample.pdf' },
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
  'duplicate-files': { contains: 'matching.txt' },
  'file-compare': { contains: 'IdenticalNo' },
  'file-hash': {
    text: createHash('sha256')
      .update(await readFile(join(fixture, 'alpha.txt')))
      .digest('hex'),
  },
  'pdf-compare': { stats: { 'Original pages': '3', 'Compared pages': '3' } },
  'invoice-hours': { file: /timesheet-invoice\.pdf/, pages: 1, pdfText: /Billable work[\s\S]*2,000.00/ },
  'pdf-merge': { pages: 6 },
  'subtitle-studio': { contains: 'Alpha fixture subtitle' },
  'pem-der-converter': { file: /\.der$/, contains: 'certificate' },
  'cert-inspector': { contains: 'fixture.example.test' },
  'cert-chain-sorter': { contains: 'fixture.example.test' },
  'pdf-insert-pages': { pages: 6 },
  'secret-scanner': { contains: 'settings.txt' },
  'cert-expiry-report': { contains: 'fixture.example.test' },
  'pem-bundle-splitter': { contains: 'certificate.pem' },
  'msgpack-viewer': { contains: 'Ada' },
  'mbox-viewer': { stats: { Messages: '2' }, contains: 'First fixture' },
  'eml-viewer': { stats: { Attachments: '1' }, contains: 'Fixture mail' },
  'regex-explainer': { contains: 'Character class' },
  '7z-browser': { file: /inside\.txt$/, stats: { Files: '1' } },
  'sums-verifier': { stats: { Verified: '1' } },
  'phash-duplicates': { stats: { Images: '2' } },
  'folder-compare': { stats: { 'Only in A': '0', 'Only in B': '0', Changed: '0' }, contains: 'Same' },
  'empty-folders': { stats: { Folders: '2' } },
  'pdf-form-inspector': { stats: { Fields: '3' }, contains: 'Subscribe' },
  'epub-builder': { stats: { Chapters: '2' } },
  'cbz-reader': { stats: { Pages: '2' } },
  'cbz-creator': { stats: { Pages: '2' } },
  'archive-converter': { stats: { Entries: '2' } },
  'dicom-viewer': { stats: { Modality: 'CT' } },
  'avro-inspector': { stats: { Records: '2' }, contains: 'Ada' },
  'bson-viewer': { stats: { Keys: '4' }, contains: '"Ada"' },
  'wasm-inspector': { stats: { Imports: '1', Exports: '2', Functions: '1' }, contains: 'main' },
  'stego-tool': { stats: { Bytes: '14' } },
  'sprite-sheet': { stats: { Frames: '2' } },
  'blurhash': { stats: { Hash: 'LzHcgnj[fQj[{ajsfQjsw~fQfQfQ' } },
  'loudness-meter': { stats: { 'Integrated LUFS': '-21.8' } },
  'pii-scanner': { stats: { Matches: '5' } },
  'file-vault': { stats: { Files: '2' } },
  'shamir-secret-sharing': { stats: { Shares: '5', Threshold: '3' } },
  'recipe-scaler': { stats: { Scaled: '4' }, contains: '1 1/2' },
  'crontab-generator': { contains: '0 9 * * 1-5' },
  'basic-auth-header': { contains: 'Authorization: Basic' },
  'eta-calculator': { contains: 'Distance (km)' },
  'email-normalizer': { contains: '@example.com' },
  'device-information': { contains: 'Platform' },
  'ipv6-ula-generator': { contains: 'fd00::/' },
  'iban-validator': { stats: { Valid: 'Yes', Country: 'DE' } },
  'og-schemas': { file: /\.jsonld$/, contains: 'schema.org' },
  'math-evaluator': { stats: { Result: '32' } },
  'safelink-decoder': { stats: { 'Redirects unwrapped': '1' } },
  'yaml-to-toml': { file: /\.toml$/, contains: 'port = 8080' },
  'numeronym-generator': { contains: 'i18n' },
  'list-compare': { contains: 'Only in first' },
  'list-converter': { stats: { Items: '4' } },
  'string-obfuscator': { contains: '****' },
  'phone-formatter': { contains: '+442079460018' },
  'password-strength': { stats: { Verdict: 'Excellent' } },
  'token-generator': { stats: { Tokens: '10' } },
  'caesar-cipher': { contains: 'Uryyb' },
  'atbash-cipher': { contains: 'Svool' },
  'vigenere-cipher': { stats: { 'Key length': '3' } },
  'beaufort-cipher': { stats: { 'Key length': '3' } },
  'affine-cipher': { stats: { Mode: 'Encode' } },
  'playfair-cipher': { stats: { Pairs: '6' } },
  'a1z26-codec': { stats: { Characters: '11' } },
  'rc4-cipher': { stats: { 'Ciphertext bytes': '14' } },
  'xor-cipher': { stats: { 'Key bytes': '3' } },
  'legacy-hashes': { stats: { Algorithm: 'FNV-1a 32-bit' } },
  'aes-cipher': { contains: 'IV (hex)', stats: { 'Key bits': '256' } },
  'char-code-tool': { contains: '72 101' },
  'quoted-printable-codec': { contains: '=C3' },
  'hexdump-viewer': { contains: '|Hello, hexdump!|' },
  'pdf-attach-files': { file: /\.pdf$/, stats: { Pages: '3' } },
  'pdf-scale-pages': { file: /\.pdf$/, stats: { Pages: '3' } },
  'pdf-split-bookmarks': { file: /\.zip$/, stats: { Parts: '3' } },
  'pdf-validate': { file: /\.txt$/, stats: { Valid: 'Yes' } },
  'pdf-color-adjust': { file: /\.pdf$/, stats: { Pages: '3' } },
  'psd-info': { contains: 'TopBlue — 20×20 at 10,10 · opacity 50%', stats: { Layers: '2', 'Stored composite': 'No' } },
  'psd-to-png': { file: /\.png$/, stats: { Layers: '2', 'Stored composite': 'No' } },
  'wireguard-generator': { stats: { Peers: '1' }, contains: 'PersistentKeepalive' },
  'fail2ban-builder': { stats: { Service: 'sshd' }, contains: 'bantime = 3600' },
  'ufw-builder': { stats: { Rules: '3' }, contains: 'ufw allow 22/tcp' },
  'rsync-builder': { stats: { Flags: '2' }, contains: 'rsync -az' },
  'url-status-batch': { stats: { URLs: '1', Reachable: '1' } },
  'encoding-detector': { stats: { Encoding: 'UTF-8' } },
  'toml-converter': { contains: 'fixture' },
  'yaml-studio': { contains: 'fixture' },
  'sqlite-viewer': { contains: 'Ada' },
  'pdf-text-diff': { contains: 'My test record' },
  'cbor-viewer': { contains: 'Ada' },
  'spreadsheet-studio': { contains: 'Ada' },
  'parquet-viewer': { contains: 'Ada' },
  'gpx-analyzer': { contains: 'Distance (km)' },
  'tar-browser': { contains: 'alpha.txt' },
  'rtf-converter': { contains: 'Alpha fixture' },
  'decompress-tool': { file: /\.txt$/, contains: 'sample.txt' },
  'iso-browser': { contains: 'HELLO.TXT' },
  'epub-reader': { contains: 'Alpha fixture chapter text' },
  'torrent-viewer': { contains: 'test.txt' },
  'ico-extractor': { file: /\.png$/, contains: 'Icons' },
  'pdf-stamp-overlay': { pages: 3 },
  'odt-studio': { contains: 'Alpha fixture paragraph' },
  'sql-playground': { contains: 'Ada' },
  'folder-size-report': { contains: 'alpha.txt' },
  'subtitle-muxer': { file: /\.mp4$/, contains: 'subtitled' },
  'subtitle-burner': { file: /\.mp4$/, contains: 'subtitled' },
  'video-compare': { file: /\.mp4$/, contains: 'video-compare' },
  'docker-run-builder': { contains: 'compose' },
  'compose-analyzer': { contains: 'Services' },
  'dockerfile-linter': { contains: 'WarningBase' },
  'dockerfile-generator': { contains: 'Replace' },
  'reverse-proxy-generator': { contains: 'example' },
  'env-example-generator': { contains: 'Entries' },
  'compose-generator': { contains: 'services' },
  'proxy-config-checker': { contains: 'Duplicate' },
  'caddyfile-generator': { contains: 'example' },
  'env-studio': { contains: 'Entries' },
  'dns-zone-builder': { contains: 'example' },
  'systemd-hardening-checker': { contains: 'settings' },
  'nginx-generator': { contains: 'example' },
  'hosts-file-editor': { contains: 'Entries' },
  'mail-auth-records': { contains: 'include' },
  'systemd-unit-generator': { contains: 'Description' },
  'authorized-keys-linter': { contains: 'Snwikj' },
  'ssh-host-generator': { contains: 'HostName' },
  'dig-parser': { contains: 'Records' },
  'cidr-overlap-analyzer': { contains: 'Overlaps' },
  'mac-address-generator': { contains: 'rowsMAC' },
  'ssh-config-resolver': { contains: 'Options' },
  'prometheus-config-generator': { contains: 'interval' },
  'alertmanager-rules-validator': { contains: 'Alerts' },
  'known-hosts-hasher': { contains: 'produces' },
  'github-actions-linter': { contains: 'top-level' },
  'ansible-inventory-builder': { contains: 'inventory' },
  'wake-on-lan-builder': { contains: 'Browsers' },
  'github-actions-generator': { contains: 'reproducible' },
  'common-ports-reference': { contains: 'Matches' },
  'network-scan-parser': { contains: 'Formatnmap' },
  'raid-calculator': { contains: 'capacity' },
  'bip39-validator': { contains: 'Entropy' },
  'openpgp-tool': { contains: 'BEGIN PGP MESSAGE' },
  'chapter-editor': { contains: 'Chapters' },
  'cookie-inspector': { contains: 'Cookies' },
  'changelog-generator': { contains: 'Commits' },
  'video-joiner': { contains: 'Clips' },
  'graphql-formatter': { contains: 'GetUser' },
  'hash-identifier': { contains: 'another' },
  'ksuid-generator': { text: /[0-9A-Za-z]{27}/ },
  'base85-codec': { contains: '<~87cURD_*#4DfTZ)+T~>' },
  'self-signed-certificate': { contains: 'BEGIN CERTIFICATE' },
  'css-specificity': { contains: 'contributes' },
  'prettier-config-builder': { contains: 'prettierrc' },
  'regex-explainer': { contains: 'explains' },
  'breach-corpus-checker': { contains: 'appears' },
  'csv-pivot': { contains: 'ScoreAda' },
  'har-viewer': { contains: 'Requests' },
  'lockfile-analyzer': { contains: 'Packages' },
  'csv-join': { contains: 'HowLeft' },
  'patch-viewer': { contains: 'Removed' },
  'crc32-tool': { contains: 'Bytes' },
  'ulid-generator': { contains: 'Timestamp' },
  'bech32-decoder': { contains: 'Payload' },
  'confusables-checker': { contains: 'Confusable' },
  'package-json-editor': { contains: 'NameappVersion' },
  'regex-generator': { contains: 'Inferred' },
  'git-command-builder': { contains: 'new-thing' },
  'csv-unpivot': { contains: 'LovelaceScore' },
  'outlier-detector': { contains: 'Outliers' },
  'dot-diagram': { contains: 'graph.svg' },
  'binary-diff': { contains: 'Differing' },
  'csr-generator': { contains: 'BEGIN CERTIFICATE REQUEST' },
  'json-graph-viewer': { contains: 'children' },
  'color-inspector': { contains: 'Average' },
  'bip39-seed': { contains: 'equivalent' },
  'jwks-viewer': { contains: 'local-' },
  'mermaid-studio': { contains: '#localkit-' },
  'patch-applier': { contains: 'Removed' },
  'tar-tool': { contains: 'Uncompressed' },
  'hmac-signer': { contains: 'bedabfb' },
  'snowflake-decoder': { contains: 'Timestamp' },
  'hex-patcher': { contains: 'Patched' },
  'base58-codec': { contains: 'Bytes' },
  'punycode-converter': { contains: 'Domains' },
  'tailwind-sorter': { contains: 'Classes' },
  'exif-date-renamer': { contains: 'pngchart' },
  'editorconfig-generator': { contains: 'EditorConfig' },
  'cron-systemd-translator': { contains: 'expanded' },
  'csv-transpose': { contains: 'columns' },
  'csv-to-ddl': { contains: 'Columns' },
  'jsonc-formatter': { contains: 'features' },
  'ini-converter': { contains: 'Object' },
  'invisible-char-inspector': { contains: 'Characters' },
  'text-summarizer': { contains: 'Keywords' },
  'extract-ips': { contains: '192.168.1.20' },
  'braille-art-converter': { contains: 'Columns' },
  'geojson-studio': { contains: 'Features' },
  'extract-hex-colors': { contains: '#d3f578' },
  'character-metrics': { contains: 'Graphemes' },
  'openapi-explorer': { contains: 'TitleItems' },
  'nato-phonetic': { contains: 'Uniform' },
  'scene-detector': { contains: 'changes' },
  'readability-scorer': { contains: 'Sentences' },
  'html-article-extractor': { contains: 'Article' },
  'checksum-manifest': { contains: 'alpha.txt' },
  'extract-dates': { contains: '2026-01-05' },
  'markdown-slides': { contains: '<li>One</li>' },
  'extract-uuids': { contains: '550e8400' },
  'keyframes-generator': { contains: 'keyframes' },
  'perceptual-duplicate-finder': { contains: 'Similar' },
  'braille-translator': { contains: '⠃⠇⠥⠑' },
  'loudness-analyzer': { contains: 'Integrated' },
  'oklch-converter': { contains: 'Hex#7c5cffAlpha255#7c5cff9' },
  'markdown-frontmatter': { contains: 'Notes' },
  'encoding-converter': { contains: 'Characters' },
  'billable-report': { contains: 'Clients' },
  'filename-sanitizer': { contains: 'Changed' },
  'markdown-to-docx': { contains: 'structure' },
  'alt-text-checker': { contains: 'Problems' },
  'vocal-remover': { contains: 'Centered vocals' },
  'ics-generator': { contains: 'Calendar' },
  'cursor-generator': { contains: 'custom-cursor' },
  'race-splits-generator': { contains: 'Splits' },
  'design-tokens-exporter': { contains: 'primary' },
  'bandwidth-calculator': { contains: 'File' },
  'bank-statement-normalizer': { contains: 'Credits' },
  'batch-watermark': { contains: 'watermarked' },
  'clothing-size-converter': { contains: 'Chest' },
  'hashtag-analytics': { contains: 'Hashtags' },
  'content-calendar': { contains: 'Platforms' },
  'meeting-window-finder': { contains: 'No overlapping window' },
  'voltage-drop-calculator': { contains: 'Voltage' },
  'shoe-size-converter': { contains: 'US7UK6EU40CM25.01' },
  'deinterlace-tool': { contains: 'video-enhanced' },
  'ansi-art-converter': { contains: 'Columns' },
  'video-enhance': { contains: 'video-enhanced' },
  'unicode-normalizer': { contains: 'example' },
  'keyword-extractor': { contains: 'example' },
  'extract-mac-addresses': { contains: '00:11:22:33:44:55' },
  'bulk-replace-csv': { contains: 'fastrapid' },
  'markdown-table-generator': { contains: 'Columns' },
  'html-table-extractor': { contains: 'Tables' },
  'ocr-studio': { contains: 'Mean confidence' },
  'scrollbar-generator': { contains: 'Firefox' },
  'palette-contrast-matrix': { contains: 'Colors' },
  'ringtone-maker': { contains: 'Length' },
  'recurring-invoice-pack': { contains: 'Invoices' },
  'link-in-bio-generator': { contains: '<h1>Ada Lovelace</h1>' },
  'ics-parser': { contains: 'meeting' },
  'sleep-calculator': { contains: 'simplification' },
  'cooking-converter': { contains: 'Milliliters' },
  'filmstrip-sheet': { contains: 'Frames' },
  'duckdb-explorer': { contains: 'Ada' },
  'png-quantize': { file: /\.png$/, contains: 'Colors used' },
  'battery-runtime-calculator': { contains: 'Runtime (hours)' },
  'ups-runtime-calculator': { contains: 'Capacity needed (Wh)' },
  'subtitle-extractor': { contains: 'mov_text' },
  'pdf-split-outline': { contains: 'Fixture-chapter' },
  'gps-map-plot': { contains: 'None of these photos' },
  'ndjson-filter': { contains: 'Lin' },
  'sankey-generator': { contains: 'CSV uploads' },
  'mojibake-fixer': { contains: 'café' },
  'zip-doctor': { contains: 'Every entry passed' },
  'line-ending-converter': { contains: 'alpha.txt' },
  'late-fee-calculator': { contains: 'Days charged' },
  'pdf-extract': { pages: 2, pdfText: /Last visible page.*My test record/s },
  'pdf-delete-pages': { pages: 2 },
  'pdf-duplicate': { pages: 6 },
  'pdf-organizer': { pages: 2 },
  'pdf-interleave': { pages: 6 },
  'pdf-delete-blank': { pages: 2 },
  'pdf-redact': { pages: 3, pdfText: /^(?![\s\S]*My test record)[\s\S]*Last visible page/ },
  'pdf-booklet': { pages: 2 },
  'pdf-to-text': { contains: 'My test record' },
  'pdf-to-webp': { file: /\.webp$/ },
  'pdf-to-jpg': { file: /\.jpg$/ },
  'pdf-attachments': { file: /note\.txt/ },
  'pdf-images': { file: /\.png/ },
  'latex-editor': { file: /\.pdf$/, pages: 1 },
  'csv-duplicates': { stats: { 'Duplicate rows': '1' } },
  'csv-missing': { contains: 'City1' },
  'csv-split-column': { contains: 'Lovelace' },
  'csv-merge-columns': { contains: 'Ada Lovelace London' },
  'tsv-to-csv': { text: 'Name,Score\nAda,8\nLin,12' },
  'json-path': { text: '[\n  "Lin"\n]' },
  'json-unescape': { text: 'hello\nworld' },
  'json-validator': { contains: 'Valid JSON' },
  'json-schema': { contains: 'Valid against schema' },
  'json-to-typescript': { contains: 'score: number' },
  'base64-decode': { text: plain },
  'hex-decoder': { text: 'Hello' },
  'url-decoder': { text: '✓ Hello World' },
  'html-decode': { text: '<b> local & good </b>' },
  'html-entities': { text: '&lt;p&gt;a &amp; b&lt;/p&gt;' },
  'query-string-builder': { text: 'search=blue+sky&page=2' },
  'query-string-parser': { contains: 'blue sky' },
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
  'font-inspector': { contains: 'Liberation Sans' },
  'jwt-decoder': { contains: 'Valid' },
  'jwt-inspect': { contains: 'Valid' },
  'decrypt-text': { text: plain },
  'decrypt-file': { file: /encrypted\.txt$/, bytes: Buffer.from(plain) },
  'qr-scanner': { text: 'https://example.test' },
  'http-client': { contains: '200 OK' },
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
        ? ['document.pdf', 'sample.pdf']
        : accept.includes('video/')
          ? ['video.mp4']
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
                                                ? ['sample.ico']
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
  if (id === 'http-client') options.url = origin + '/';
  if (id === 'url-status-batch') options.urls = origin + '/healthz';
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

async function fill(page, id, tool) {
  const fields = Object.fromEntries(tool.fields.map((field) => [field.id, field]));
  const options = optionsFor(id, tool);
  for (const [key, value] of Object.entries(options)) {
    const field = fields[key];
    if (!field)
      throw new Error(
        'Harness references unknown field ' + key + ' (' + tool.fields.map((x) => x.id).join(',') + ')',
      );
    const control = page.locator(`#tool-form [name="${key}"]`);
    if (field.type === 'files') {
      const paths = (Array.isArray(value) ? value : [value]).map((name) => join(fixture, name));
      const directoryPath = field.directory ? await readdir(paths[0]).then(() => paths[0], () => fixture) : null;
      await control.setInputFiles(directoryPath ?? paths, { timeout: 3500 });
    } else if (field.type === 'checkbox') await control.setChecked(value, { timeout: 3500 });
    else if (field.type === 'select') await control.selectOption(String(value), { timeout: 3500 });
    else await control.fill(String(value), { timeout: 3500 });
  }
  return Object.fromEntries(tool.fields.map((field) => [field.id, options[field.id] ?? field.value]));
}

async function widgetFlow(page, id) {
  const widget = page.locator('#tool-widget .widget-panel');
  await widget.waitFor({ timeout: 5000 });
  if (id === 'keyboard-tester') {
    await page.keyboard.press('Shift+A');
    assert.match(await widget.locator('pre').textContent(), /"code": "KeyA"/);
  } else if (id === 'world-clock') {
    await widget.locator('select').selectOption('UTC');
    const now = new Date().toISOString().slice(11, 16);
    assert.match(await widget.locator('.clock-face').textContent(), new RegExp('^' + now));
  } else if (id.includes('recorder') || id === 'webcam-photo') {
    await widget.locator('[data-start]').click();
    await page.waitForFunction(() => !document.querySelector('#tool-widget [data-stop]').disabled, null, {
      timeout: 7000,
    });
    if (id === 'webcam-photo')
      await page.waitForFunction(() => document.querySelector('#tool-widget video').videoWidth > 0, null, {
        timeout: 5000,
      });
    else await page.waitForTimeout(350);
    await widget.locator('[data-stop]').click();
    const link = widget.locator('a[download]');
    await link.waitFor({ timeout: 5000 });
    const contents = await link.evaluate(async (link) => ({
      name: link.download,
      bytes: Array.from(new Uint8Array(await (await fetch(link.href)).arrayBuffer())),
    }));
    assert.ok(contents.bytes.length > 100, 'Recorder output has meaningful data');
    const exports = [{ name: contents.name, bytes: Buffer.from(contents.bytes) }];
    await verifyMedia(id, exports, { output, fixture });
    return {
      files: [{ name: contents.name, n: contents.bytes.length }],
      exportChecked: true,
      sim: id === 'screen-recorder',
    };
  } else if (id === 'stopwatch') {
    await widget.locator('[data-start]').click();
    await page.waitForFunction(() => document.querySelector('.clock-face').textContent !== '00:00:00', null, {
      timeout: 2500,
    });
    await widget.locator('[data-lap]').click();
    assert.equal(await widget.locator('li').count(), 1);
    await widget.locator('[data-reset]').click();
    assert.equal(await widget.locator('.clock-face').textContent(), '00:00:00');
  } else if (id === 'metronome') {
    await widget.locator('input').fill('240');
    assert.equal(await widget.locator('.clock-face').textContent(), '240 BPM');
    await widget.locator('[data-start]').click();
    await page.waitForTimeout(300);
    await widget.locator('[data-pause]').click();
  } else if (id === 'tap-tempo') {
    await widget.locator('[data-start]').click();
    await page.waitForTimeout(150);
    await widget.locator('[data-start]').click();
    assert.match(await widget.locator('.clock-face').textContent(), /BPM/);
  } else if (id === 'interval-timer') {
    await widget.locator('[data-work]').fill('1');
    await widget.locator('[data-rest]').fill('1');
    await widget.locator('[data-rounds]').fill('1');
    await widget.locator('[data-start]').click();
    await page.waitForFunction(
      () => document.querySelector('#tool-widget [role=status]')?.textContent === 'All rounds complete.',
      null,
      { timeout: 6000 },
    );
  } else if (id === 'emoji-picker') {
    await widget.locator('[data-query]').fill('smile');
    await page.waitForTimeout(300);
    assert.ok(await widget.locator('.emoji-grid button').count() > 0, 'Emoji search returned no results');
    await widget.locator('.emoji-grid button').first().click();
  } else if (id === 'kanban-board') {
    await widget.locator('[data-card]').fill('Verify card');
    await widget.locator('[data-start]').click();
    assert.match(await widget.textContent(), /Verify card/);
  } else if (id === 'countdown-board') {
    await widget.locator('[data-name]').fill('Verify event');
    await widget.locator('[data-start]').click();
    assert.match(await widget.textContent(), /Verify event/);
  } else if (id === 'piano-keyboard') {
    await widget.locator('[data-keys] button').first().click();
    await page.waitForTimeout(250);
    assert.ok(((await widget.textContent()) || '').trim().length > 0, 'Piano widget rendered no content');
  } else if (id === 'scratchpad') {
    await widget.locator('textarea').fill('Verify note');
    assert.equal(await widget.locator('textarea').inputValue(), 'Verify note');
  } else if (id === 'audio-trim-widget' || id === 'video-trim-widget') {
    const isAudio = id.startsWith('audio');
    await widget.locator('[data-file]').setInputFiles(join(fixture, isAudio ? 'sound.wav' : 'video.mp4'));
    if (isAudio)
      await page.waitForFunction(() => !document.querySelector('#tool-widget [data-export]').disabled, null, { timeout: 30000 });
    else
      await page.waitForFunction(() => document.querySelector('#tool-widget video')?.duration > 0, null, { timeout: 30000 });
    await widget.locator('[data-start]').evaluate((element) => {
      element.value = '0.1';
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await widget.locator('[data-end]').evaluate((element) => {
      element.value = '0.6';
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await widget.locator('[data-seek-start]').click();
    await widget.locator('[data-export]').click();
    const link = widget.locator('a[download]');
    await link.waitFor({ timeout: 90000 });
    const contents = await link.evaluate(async (link) => ({
      name: link.download,
      bytes: Array.from(new Uint8Array(await (await fetch(link.href)).arrayBuffer())),
    }));
    assert.ok(contents.bytes.length > 100, 'Trim export has meaningful data');
    await verifyMedia(id, [{ name: contents.name, bytes: Buffer.from(contents.bytes) }], { output, fixture });
    return { files: [{ name: contents.name, n: contents.bytes.length }], exportChecked: true };
  } else if (
    ['box-model-visualizer', 'flexbox-playground', 'grid-playground', 'easing-editor', 'read-aloud', 'whiteboard', 'barcode-scanner', 'secure-notes', 'font-specimen', 'clipboard-manager', 'snippets', 'habit-tracker', 'budget-tracker', 'noise-mixer', 'm3u-player', 'eyedropper-picker', 'serial-console', 'bubble-level', 'camera-filters', 'flashcards', 'typing-test', 'ear-trainer', 'chord-library', 'logic-gates', 'fake-terminal', 'snake-game', 'minesweeper', 'game-2048', 'subscriptions-tracker', 'calendar-planner', 'days-until', 'bpm-key-finder', 'colorblind-simulator', 'image-editor', 'gif-editor', 'pdf-suite', 'data-suite', 'video-suite', 'audio-suite', 'text-suite', 'vector-suite', 'document-suite', 'social-suite', 'vault-suite'].includes(id)
  ) {
    assert.ok(((await widget.textContent()) || '').trim().length > 0, id + ' widget rendered no content');
  } else {
    if (id === 'pomodoro-timer') {
      await widget.locator('[data-break]').click();
      assert.equal(await widget.locator('input').inputValue(), '5');
    }
    await widget.locator('input').fill('0.01');
    await widget.locator('[data-start]').click();
    await page.waitForFunction(
      () => document.querySelector('#tool-widget [role=status]').textContent === 'Time’s up.',
      null,
      { timeout: 2500 },
    );
    await widget.locator('[data-reset]').click();
    assert.equal(await widget.locator('[role=status]').textContent(), '');
  }
  return {};
}

const integrity = {
  '.png': (bytes) => bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
  '.jpg': (bytes) => bytes[0] === 255 && bytes[1] === 216 && bytes.at(-1) === 217,
  '.webp': (bytes) => bytes.subarray(0, 4).toString() === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
  '.gif': (bytes) => /^GIF8[79]a/.test(bytes.subarray(0, 6).toString()),
  '.wav': (bytes) =>
    bytes.subarray(0, 4).toString() === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WAVE' &&
    bytes.length > 44,
  '.mp4': (bytes) => bytes.toString('ascii', 4, 8) === 'ftyp',
  '.ico': (bytes) => bytes.readUInt16LE(2) === 1 && bytes.readUInt16LE(4) > 0,
  '.pdf': (bytes) => bytes.subarray(0, 5).toString() === '%PDF-',
  '.svg': (bytes) => /<svg\b/.test(bytes.toString().slice(0, 500)),
  '.json': (bytes) => {
    JSON.parse(bytes);
    return true;
  },
  '.zip': async (bytes) => {
    const zip = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false });
    try {
      return (await zip.getEntries()).some((entry) => !entry.directory);
    } finally {
      await zip.close();
    }
  },
};

await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.LOCALKIT_TEST_CHROMIUM,
  args: [
    '--no-sandbox',
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--mute-audio',
  ],
});
const selected = catalog.filter(([id, , cat]) => !interest.size || interest.has(id) || interest.has(cat));
const result = [];
const external = new Set();
const buckets = Array.from({ length: 5 }, () => []);
const heavy = new Set(['pdf', 'media']);
let counter = 0;
for (const row of selected) {
  if (heavy.has(row[2]) || row[0] === 'latex-editor') buckets[row[2] === 'pdf' ? 0 : 1].push(row);
  else buckets[2 + (counter++ % 3)].push(row);
}
async function sweep(rows) {
  if (!rows.length) return;
  const context = await browser.newContext({
    serviceWorkers: 'block',
    permissions: ['camera', 'microphone'],
    acceptDownloads: true,
  });
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (!['http:', 'https:'].includes(url.protocol) || [origin, widgetOrigin].includes(url.origin))
      return route.continue();
    external.add(url.origin);
    return route.abort();
  });
  await context.addInitScript(() => {
    if (navigator.mediaDevices)
      navigator.mediaDevices.getDisplayMedia = async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 200;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#145577';
        ctx.fillRect(0, 0, 320, 200);
        return canvas.captureStream(20);
      };
  });
  const page = await context.newPage({ viewport: { width: 1280, height: 800 } });
  let current,
    errors = [];
  page.on('pageerror', (error) => {
    if (current) errors.push(error.message);
  });
  for (const [id, name, category] of rows) {
    const start = Date.now();
    current = id;
    errors = [];
    const checks = expected[id] || {};
    try {
      const tool = definitions[id];
      const target = tool.run ? origin : widgetOrigin;
      await page.goto(target + '/#/tool/' + id, { waitUntil: 'domcontentloaded', timeout: 7000 });
      await page.waitForFunction((name) => document.querySelector('main h1')?.textContent === name, name, {
        timeout: 4500,
      });
      let summary;
      if (!tool.run) {
        summary = { ...(await widgetFlow(page, id)), outputChecked: true };
      } else {
        const values = await fill(page, id, tool);
        const form = page.locator('#tool-form');
        // Avoid capturing untouched autocalculation. Click through the real UI and wait for submission to clear.
        await form.locator('#run').click({ timeout: 4500 });
        await page.waitForFunction(
          () => {
            const form = document.querySelector('#tool-form'),
              result = document.querySelector('#result');
            return (
              form &&
              !form.hasAttribute('aria-busy') &&
              result?.firstElementChild &&
              !result.querySelector('.result-empty')
            );
          },
          null,
          { timeout: id === 'latex-editor' || id === 'duckdb-explorer' ? 120000 : 14000 },
        );
        summary = await page.locator('#result').evaluate(async (result) => {
          const files = [];
          for (const link of result.querySelectorAll('a.download-link')) {
            const blob = await (await fetch(link.href)).blob();
            const bytes = new Uint8Array(await blob.arrayBuffer());
            let data = '';
            for (let i = 0; i < bytes.length; i += 8192)
              data += String.fromCharCode(...bytes.subarray(i, i + 8192));
            files.push({ name: link.download, n: blob.size, type: blob.type, data: btoa(data) });
          }
          const stats = Object.fromEntries(
            [...result.querySelectorAll('.stats div')].map((el) => [
              el.querySelector('dt').textContent,
              el.querySelector('dd').textContent,
            ]),
          );
          return {
            content: result.textContent,
            text: result.querySelector('.text-output, .diff-output')?.textContent,
            error: result.querySelector('.error')?.textContent,
            stats,
            files,
            canvas: result.querySelector('canvas') ? true : undefined,
            canvasSize: [...result.querySelectorAll('canvas')].map((canvas) => [
              canvas.width,
              canvas.height,
            ])[0],
            table: [...result.querySelectorAll('tbody tr')].map((row) =>
              [...row.cells].map((cell) => cell.textContent),
            ),

            rows: result.querySelectorAll('tbody tr').length,
          };
        });
        if (summary.error) throw new Error(summary.error);
        assert.ok(summary.content.trim() || summary.canvas, 'Missing visible output');
        assert.notEqual(summary.content, 'No output.');
        assert.doesNotMatch(summary.content, /^(Working…|Loading.*…|.*\bNaN\b)$/);
        if (checks.contains)
          assert.ok(
            summary.content.includes(checks.contains),
            'Expected to see ' + checks.contains + ' but got ' + summary.content.slice(0, 240),
          );
        if (checks.text instanceof RegExp) assert.match(summary.text, checks.text);
        else if (checks.text !== undefined) assert.equal(summary.text, checks.text);
        if (checks.stats)
          for (const [label, value] of Object.entries(checks.stats))
            assert.equal(summary.stats[label], value);
        if (checks.file)
          assert.ok(
            summary.files.some((file) => checks.file.test(file.name)),
            'Expected export ' + checks.file,
          );
        const exportedFiles = [];
        for (const [i, file] of summary.files.entries()) {
          const ext = file.name.match(/\.[a-z0-9]+$/i)?.[0]?.toLowerCase();
          const bytes = Buffer.from(file.data, 'base64');
          exportedFiles.push({ name: file.name, bytes });
          delete file.data;
          assert.ok(bytes.length > 0, file.name + ' is empty');
          if (integrity[ext]) assert.ok(await integrity[ext](bytes), 'Invalid ' + file.name);
          if (checks.pages && ext === '.pdf') {
            const pdf = await PDFDocument.load(bytes);
            assert.equal(pdf.getPageCount(), checks.pages);
          }
          if (checks.bytes && !i) assert.deepEqual(bytes, checks.bytes);
          if (
            checks.pdfText ||
            [
              'pdf-unlock',
              'pdf-restrict',
              'pdf-change-password',
              'pdf-flatten',
              'pdf-remove-metadata',
              'zip-create',
              'image-redact',
              'audio-trimmer',
              'video-trim',
              'mute-video',
              'video-crop',
              'stereo-to-mono',
              'encrypt-file',
            ].includes(id)
          ) {
            const exported = join(output, id + '-' + i + (ext || '.bin'));
            await writeFile(exported, bytes);
            if (checks.pdfText)
              assert.match(toolCommand('pdftotext', [exported, '-']).toString(), checks.pdfText);
            if (id === 'pdf-restrict') {
              const encryption = toolCommand('qpdf', ['--show-encryption', exported]).toString();
              assert.match(encryption, /Supplied password is user password/);
              for (const restriction of [
                'extract for any purpose',
                'print high resolution',
                'modify anything',
              ]) {
                assert.ok(encryption.includes(restriction + ': not allowed'));
              }
            }
            if (['audio-trimmer', 'video-trim', 'mute-video', 'video-crop', 'stereo-to-mono'].includes(id)) {
              const metadata = JSON.parse(
                toolCommand('ffprobe', [
                  '-v',
                  'error',
                  '-show_streams',
                  '-show_format',
                  '-of',
                  'json',
                  exported,
                ]),
              );
              if (id === 'stereo-to-mono') assert.equal(metadata.streams[0].channels, 1);
              if (id === 'mute-video')
                assert.ok(metadata.streams.every((stream) => stream.codec_type !== 'audio'));
              if (id.endsWith('trim') || id.endsWith('trimmer'))
                assert.ok(Math.abs(Number(metadata.format.duration) - 0.75) < 0.16);
              if (id === 'video-crop') assert.equal(metadata.streams[0].width, values.w);
            }
          }
          if (['remove-metadata', 'exif-remover'].includes(id)) {
            const original = await readFile(join(fixture, 'metadata' + ext));
            assert.ok(original.includes('Synthetic private note'));
            assert.ok(!bytes.includes('Synthetic private note'));
            if (ext === '.jpg') assert.deepEqual(bytes, await readFile(join(fixture, 'chart.jpg')));
            if (ext === '.webp') assert.deepEqual(bytes, await readFile(join(fixture, 'chart.webp')));
          }
        }
        const context = { output, fixture, values, page };
        const screenChecked = await verifyScreen(id, summary, context);
        const exportChecked =
          exportedFiles.length &&
          ((await verifyDownloads(id, exportedFiles, context)) ||
            (await verifyImages(id, exportedFiles, values, fixture)) ||
            (await verifyMedia(id, exportedFiles, context)));
        summary.exportChecked = Boolean(exportChecked);
        summary.outputChecked =
          screenChecked ||
          Boolean(exportChecked) ||
          Boolean(
            checks.text || checks.stats || checks.contains || checks.bytes || checks.pdfText || checks.pages,
          );
        if (summary.text?.length > 350) summary.text = summary.text.slice(0, 350);
        summary.content = summary.content.slice(0, 350);
      }
      if (id === 'pdf-compare') {
        assert.ok(summary.canvas);
        const changes = await page.locator('#result tbody td:nth-child(2)').allTextContents();
        assert.ok(Number.parseFloat(changes[0]) > 0);
        assert.equal(changes[1], '0.00%');
      }
      if (id === 'pdf-presentation') {
        const controls = page.getByRole('group', { name: 'PDF presentation controls' });
        await controls.getByRole('button', { name: 'Full screen', exact: true }).click({ timeout: 5000 });
        await page.waitForFunction(() => !!document.fullscreenElement, null, { timeout: 5000 });
        await page.keyboard.press('ArrowRight');
        await controls.getByText('Page 2 of 3').waitFor({ timeout: 5000 });
        await page.keyboard.press('End');
        await controls.getByText('Page 3 of 3').waitFor({ timeout: 5000 });
        await controls.getByRole('button', { name: 'Exit full screen' }).click();
        await page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 5000 });
      }
      assert.equal(summary.outputChecked, true, 'No assertion checked the result of this tool.');
      if (summary.files?.length)
        assert.equal(summary.exportChecked, true, 'No assertion checked the exports.');
      assert.deepEqual(errors, []);
      result.push({ id, category, status: 'pass', ms: Date.now() - start, ...summary });
    } catch (error) {
      const visible = await page
        .locator('#result')
        .textContent({ timeout: 500 })
        .catch(() => '');
      const message = String(error.message).replaceAll('\n', ' ').slice(0, 420);
      result.push({
        id,
        category,
        status: 'fail',
        error: message,
        visible: visible.slice(0, 200),
        ms: Date.now() - start,
      });
      console.log('FAIL', id, message, visible.slice(0, 125));
    }
    if (result.length % 50 === 0)
      console.log(
        'Progress',
        result.length,
        '/',
        selected.length,
        'passed',
        result.filter((row) => row.status === 'pass').length,
      );
  }
  await context.close();
}
try {
  await Promise.all(buckets.map(sweep));
} finally {
  await browser.close();
  await writeFile(
    join(output, 'results.json'),
    JSON.stringify({ results: result, external: [...external] }, null, 2),
  );
}
const failures = result.filter((row) => row.status === 'fail').map((row) => row.id);
console.log({
  attempted: result.length,
  passed: result.length - failures.length,
  failures,
  external: [...external],
  report: join(output, 'results.json'),
});
if (!result.length || failures.length || external.size) process.exitCode = 1;
