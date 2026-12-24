import assert from 'node:assert/strict';
import { createDecipheriv, createHash, createHmac, scryptSync } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { calculationInputs, numericalResults } from './calculations.mjs';

const countText = 'One two. Three four!\n\nFive?';
const messyLines = ' Beta \n\nAlpha\nAlpha';
const caseText = 'BlueSky item_42';
const uuid4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const digest = (message) => createHash('sha256').update(message).digest('hex');
const bytes = Buffer.from('Alpha fixture\n');
const privateCode = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

export const screenInputs = {
  ...calculationInputs,
  ...Object.fromEntries(
    [
      'word-counter',
      'character-counter',
      'text-analyzer',
      'sentence-counter',
      'line-counter',
      'paragraph-counter',
      'reading-time',
    ].map((id) => [id, { input: countText }]),
  ),
  ...Object.fromEntries(
    [
      'case-converter',
      'camel-case',
      'pascal-case',
      'snake-case',
      'kebab-case',
      'constant-case',
      'dot-case',
      'path-case',
      'uppercase',
      'lowercase',
      'title-case',
      'sentence-case',
    ].map((id) => [id, { input: caseText }]),
  ),
  ...Object.fromEntries(
    [
      'remove-duplicate-lines',
      'reverse-lines',
      'remove-empty-lines',
      'trim-whitespace',
      'text-cleaner',
      'shuffle-lines',
      'line-numbers',
    ].map((id) => [id, { input: messyLines }]),
  ),
  ...Object.fromEntries(
    [
      'bold-text-generator',
      'bubble-text',
      'cursive-text-generator',
      'fancy-text-generator',
      'italic-text-generator',
      'small-caps-text',
      'strikethrough-text',
      'upside-down-text',
    ].map((id) => [id, { input: 'Ab9' }]),
  ),
  ...Object.fromEntries(
    [
      'hex-encoder',
      'ascii-converter',
      'binary-converter',
      'octal-converter',
      'unicode-converter',
      'code-point-converter',
      'base64',
      'unicode-inspector',
    ].map((id) => [id, { input: 'Aé' }]),
  ),
  'base32-encoder': { input: 'foobar' },
  'caption-formatter': { input: 'First line\n\nSecond line  ' },
  'line-break-formatter': { input: 'First line\n\nSecond line  ' },
  'social-character-counter': { input: 'Two words.' },
  'thread-splitter': {
    input: 'The first part of the post has three more parts for a local test.',
    limit: 28,
  },
  'remove-extra-spaces': { input: 'First  line\n  Next\tword' },
  'sort-lines': { input: 'file20\nfile2\nfile1' },
  'whitespace-visualizer': { input: 'a b\tc\nx' },
  'extract-numbers': { input: 'Amounts: +12, -3.5 and .25' },
  'hash-generator': { input: 'abc' },
  'image-to-ascii': { files: 'contrast.png' },
  'morse-code': { input: 'SOS 2' },
  rot13: { input: 'Hello, World!' },
  'regex-escape': { input: 'name[0] (+).' },
  'regex-library': { key: 'Hex color' },
  'regex-tester': { input: 'Order A-123, B-456.', pattern: '([A-Z])-(\\d+)' },
  'user-agent': { input: 'Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0' },
  'url-encoder': { input: '✓ + /' },
  'utm-builder': { source: 'newsletter', medium: 'email', campaign: 'summer launch' },
  'totp-generator': { secret: privateCode },
};

const exactText = {
  'ascii-converter': '65 195 169',
  'base32-encoder': 'MZXW6YTBOI======',
  base64: 'QcOp',
  'binary-converter': '01000001 11000011 10101001',
  'octal-converter': '101 303 251',
  'code-point-converter': 'U+0041 U+00E9',
  'unicode-converter': 'U+0041 U+00E9',
  'hex-encoder': '41c3a9',
  'hex-decoder': 'Hello',
  'hash-generator': digest('abc'),
  'file-hash': digest(bytes),
  'morse-code': '... --- ... / ..---',
  rot13: 'Uryyb, Jbeyq!',
  'regex-escape': String.raw`name\[0\] \(\+\)\.`,
  'url-encoder': '%E2%9C%93%20%2B%20%2F',
  'url-decoder': '✓ Hello World',
  'url-cleaner': 'https://example.test/path?original=a#fragment',
  'utm-cleaner': 'https://example.test/path?original=a#fragment',
  'utm-builder':
    'https://example.test/path?original=a&utm_source=newsletter&utm_medium=email&utm_campaign=summer+launch#fragment',
  'conventional-commit': 'feat: Add a fixture',
  'git-branch-name': 'feature/fixture-hello-world',
  'semver-calculator': '2.0.0',
  'cidr-splitter': '192.168.1.0/26\n192.168.1.64/26\n192.168.1.128/26\n192.168.1.192/26',
  'ip-range-to-cidr': '192.168.1.0/24',
  'sql-minifier': 'SELECT * FROM records WHERE id = 1;',
  'sql-in-clause': "IN ('one', 'two', 'O''Reilly')",
  'html-minifier': '<section><h1>Local title</h1><p>Test <strong>body</strong>.</p></section>',
  'html-to-markdown': '# Local title\n\nTest **body**.',
  'strip-html-tags': 'Local title\n\nTest body.',
  'markdown-toc': '- [Local title](#local-title)\n  - [Subheading](#subheading)',
  'markdown-link-extractor': 'Example\thttps://example.test/',
  'markdown-formatter': '# Local title\n\n## Subheading\n\n[Example](https://example.test/) and **bold**.\n',
  'find-replace': 'blue two blue',
  'extract-numbers': '+12\n-3.5\n.25',
  'extract-phone-numbers': '+1 202-555-0123',
  'extract-emails': 'demo@example.test',
  'extract-hashtags': '#LocalKit',
  'extract-mentions': '@fixture',
  'extract-urls': 'https://example.test/path',
  'case-converter': 'blueSkyItem42',
  'camel-case': 'blueSkyItem42',
  'pascal-case': 'BlueSkyItem42',
  'snake-case': 'blue_sky_item_42',
  'kebab-case': 'blue-sky-item-42',
  'constant-case': 'BLUE_SKY_ITEM_42',
  'dot-case': 'blue.sky.item.42',
  'path-case': 'blue/sky/item/42',
  'slug-generator':
    'blue-sky-today-blue-sky-today-visit-https-example-test-path-or-email-demo-example-test-ask-fixture-on-localkit-dial-1-202-555-0123',
  lowercase: 'bluesky item_42',
  uppercase: 'BLUESKY ITEM_42',
  'title-case': 'Bluesky Item_42',
  'sentence-case': 'Bluesky item_42',
  'remove-duplicate-lines': ' Beta \n\nAlpha',
  'reverse-lines': 'Alpha\nAlpha\n\n Beta ',
  'remove-empty-lines': ' Beta \nAlpha\nAlpha',
  'trim-whitespace': 'Beta\n\nAlpha\nAlpha',
  'remove-extra-spaces': 'First line\n Next word',
  'text-cleaner': 'Beta\nAlpha\nAlpha',
  'line-numbers': '1   Beta \n2  \n3  Alpha\n4  Alpha',
  'sort-lines': 'file1\nfile2\nfile20',
  'whitespace-visualizer': 'a·b⇥c↵\nx',
  'bold-text-generator': '𝐀𝐛𝟗',
  'fancy-text-generator': '𝐀𝐛𝟗',
  'bubble-text': 'Ⓐⓑ⑨',
  'cursive-text-generator': '𝓐𝓫9',
  'italic-text-generator': '𝐴𝑏9',
  'small-caps-text': 'ᴀʙ9',
  'strikethrough-text': 'A̶b̶9̶',
  'upside-down-text': '6qɐ',
  'fancy-to-plain-text': 'Alpha',
  'smart-quotes': '"Hello" and \'goodbye\'.',
  'caption-formatter': 'First line\n\nSecond line',
  'line-break-formatter': 'First line\n\u2063\nSecond line',
  'hashtag-formatter': /^#localkit #Other$/i,
  'text-redactor': '[redacted] contacted [email].',
  'javascript-playground': '[4,9,25]',
  'css-minifier': 'main{color:red;margin:0;}',
  'sql-formatter': /^SELECT\s+name\s+FROM\s+accounts\s+WHERE\s+id = 1/,
  'css-formatter': /^main \{\s+color: red;\s+margin: 0;\s+\}/,
  'html-formatter':
    /^<section>\s+<h1>Local title<\/h1>\s+<p>Test <strong>body<\/strong>\.<\/p>\s+<\/section>/,
  'xml-formatter': '<root>\n  <item>1</item>\n</root>',
  'xml-validator': 'Valid XML.',
  'yaml-formatter': /^a:\s+- 1\s+- 2\s*$/,
  'yaml-json': '{\n  "a": 2\n}',
  'json-schema': 'Valid against schema.',
  'json-to-typescript': /name: string;\s+score: number;/,
  'border-radius': /border-radius: 24px 24px 24px 24px;/,
  'clamp-generator': /clamp\(16px, 12\.0000px \+ 1\.1111vw, 28px\)/,
  'responsive-font-calculator': /clamp\(16px, 12\.0000px \+ 1\.1111vw, 28px\)/,
  'css-blob-generator': /border-radius: 62% 38% 62% 38% \/ 45% 55% 45% 55%;/,
  'css-button-generator': /background: #d3f578;[\s\S]*border-radius: 12px;[\s\S]*padding: 18px;/,
  'css-shadow': /box-shadow: 8px 9px 20px 0px #576650;/,
  'text-shadow-generator': /text-shadow: 8px 9px 20px #606e54;/,
  'neumorphism-generator': /box-shadow: 8px 9px 20px #0003, -8px -9px 20px #fff9;/,
  'neo-brutalism-generator': /border: 3px solid #282c26;[\s\S]*box-shadow: 8px 9px 0 #282c26;/,
  'glassmorphism-generator': /background: rgb\(255 255 255 \/ 35%\);[\s\S]*backdrop-filter: blur\(12px\);/,
  'font-pairing': /font-family: "Georgia", serif;[\s\S]*font-family: "system-ui", sans-serif;/,
  'type-scale': /--size-0: 16\.00px;[\s\S]*--size-3: 31\.25px;/,
  'spacing-calculator': /--space-1: 4px;[\s\S]*--space-10: 40px;/,
};
const count = { Words: 5, Sentences: 3, Paragraphs: 2, Lines: 3 };
const diff = { Added: 1, Removed: 1 };
const dimensions = { Width: 384, Height: 256, 'Aspect ratio': 1.5, Type: 'image/png' };
const stats = {
  ...numericalResults,
  'json-diff': { Added: 0, Removed: 0 },
  'json-validator': { Status: 'Valid JSON', Type: 'Array' },
  'word-counter': { Words: count.Words, Sentences: count.Sentences },
  'character-counter': { Characters: 27, 'Without spaces': 22, Bytes: 27 },
  'text-analyzer': count,
  'sentence-counter': { Sentences: count.Sentences },
  'paragraph-counter': { Paragraphs: count.Paragraphs },
  'line-counter': { Lines: count.Lines },
  'reading-time': { Words: 5, 'Reading time': '1 min', 'Speaking time': '1 min' },
  'markdown-diff': diff,
  'text-diff': diff,
  'diff-checker': diff,
  'image-viewer': dimensions,
  'image-metadata': dimensions,
  'image-dimensions': dimensions,
  'exif-viewer': dimensions,
  'pdf-page-counter': { 'Total pages': 6 },
  'pdf-compare': { 'Original pages': 3, 'Compared pages': 3 },
  'pdf-inspector': { Pages: 3, Title: 'LocalKit PDF fixture', Author: 'Test fixture', Version: '1.7' },
  'pdf-page-dimensions': { Pages: 3 },
  'pdf-size-analyzer': { Pages: 3 },
  'pdf-structure': { Pages: 3, Title: 'LocalKit PDF fixture', Version: '1.7' },
  'pdf-version': { Pages: 3, Version: '1.7' },
  'pdf-viewer': { Page: 1, Pages: 3 },
  'pdf-presentation': { Page: 1, Pages: 3 },
  'pdf-word-counter': { Pages: 3, Words: 6 },
  'pdf-fonts': { Pages: 3, Resources: 1 },
  'pdf-color-space': { Pages: 3 },
  'audio-inspector': { Name: 'sound.wav', Format: /WAV/, 'Duration (s)': 2 },
  'video-inspector': { Name: 'video.mp4', Format: /MOV/, 'Duration (s)': 2 },
  'file-type-detector': { 'Detected MIME': 'image/png', 'Detected extension': 'png' },
  'file-compare': { Identical: 'No', 'First difference': 0, 'First bytes': 14 },
  'file-inspector': { Name: 'alpha.txt', Bytes: 14, 'Reported MIME': 'text/plain' },
  'hex-viewer': { Name: 'alpha.txt', Bytes: 14 },
  'duplicate-files': { 'Duplicate groups': 1 },
  'folder-inspector': { Files: 2, Bytes: 28 },
  'file-size-analyzer': { Files: 2 },
  'zip-browser': { Entries: 2 },
  'font-inspector': { Name: 'Liberation Sans', 'Units per em': 2048 },
  'github-url-parser': { Owner: 'example', Repository: 'fixture', Branch: 'main', Path: 'readme.md' },
  'subnet-calculator': {
    Network: '192.168.1.0/24',
    First: '192.168.1.0',
    Last: '192.168.1.255',
    Addresses: 256,
    'Subnet mask': '255.255.255.0',
    'Usable hosts': 254,
  },
  'ipv6-calculator': {
    Network: '2001:db8::/48',
    First: '2001:db8::',
    Last: '2001:db8:0:ffff:ffff:ffff:ffff:ffff',
    Addresses: (1n << 80n).toString(),
  },
  'ip-converter': { Decimal: 3232235777, Hexadecimal: 'c0a80101' },
  'chmod-calculator': { Octal: '755', Symbolic: 'rwxr-xr-x' },
  'cron-helper': { Minute: '0', Hour: '8', 'Day of week': '1-5' },
  'semver-parser': { Major: 2, Minor: 4, Patch: 1, Prerelease: 'alpha.2', Build: 'test' },
  'url-parser': {
    Origin: 'https://example.test',
    Protocol: 'https:',
    Host: 'example.test',
    Path: '/path',
    Fragment: '#fragment',
  },
  'user-agent': { Browser: 'Firefox/127.0', Mobile: 'No' },
  'browser-info': { Browser: /Chrome\// },
  'http-client': { Status: '200 OK' },
  'jwt-decoder': { Algorithm: 'HS256', Signature: 'Valid', Expired: 'No' },
  'jwt-inspect': { Algorithm: 'HS256', Signature: 'Valid', Expired: 'No' },
  'color-tools': { HEX: '#d3f578', RGB: 'rgb(211 245 120 / 1)' },
  'contrast-checker': { 'Contrast ratio': '12.54:1', 'AA normal text': 'Pass' },
  'social-character-counter': { Characters: 10, Words: 2 },
  'csv-validator': { Rows: 4, Columns: 3, 'Duplicate headers': 0 },
};
const tables = {
  'csv-analyzer': [['Score', 'Number', '0', '3', '4', '12', '9']],
  'csv-missing': [['City', '1', '25%']],
  'query-string-parser': [
    ['search', 'blue sky'],
    ['page', '2'],
  ],
  'unicode-inspector': [
    ['A', 'U+0041', '41'],
    ['é', 'U+00E9', 'c3 a9'],
  ],
  'duplicate-word-finder': [
    ['blue', '2'],
    ['sky', '2'],
  ],
  'repeated-phrase-finder': [['blue sky today', '2']],
  'http-status': [
    ['200', 'OK'],
    ['404', 'Not Found'],
  ],
  'http-headers-reference': [['Content-Type', 'Body media type']],
  'git-commands': [['git status --short', 'Show working tree changes']],
  'mime-lookup': [['png', 'image/png']],
  'pdf-page-dimensions': [
    ['1', '360', '270', '0'],
    ['2', '360', '270', '0'],
    ['3', '360', '270', '0'],
  ],
  'pdf-fonts': [['/Helvetica', '1, 3']],
  'social-character-counter': [['X post', '280', '270']],
  'audio-inspector': [['0', 'audio', 'pcm_s16le', '—', '22050', '2', '0/0']],
};
const httpHost = 'https://example.test/path?original=a&utm_source=fixture#fragment';
const properties = {
  'random-number': (s) => everyLine(s.text, 5, /^(?:[1-9][0-9]?|100)$/),
  'random-color': (s) => everyLine(s.text, 6, /^#[a-f0-9]{6}$/),
  'random-name': (s) =>
    everyLine(
      s.text,
      3,
      /^(Ada Brooks|Lin Chen|Mo Patel|Avery Reed|Maya Khan|Jules Rivera|Noah Ellis|Sana Park|Remy Singh|Rafa Silva)$/,
    ),
  'random-picker': (s) => everyLine(s.text, 1, /^(Alpha|Beta|Gamma)$/),
  'random-hex': (s) => assert.match(s.text, /^[a-f0-9]{64}$/),
  'random-base64': (s) => assert.match(s.text, /^[A-Za-z0-9+/]{43}=$/),
  'secret-generator': (s) => assert.match(s.text, /^[A-Za-z0-9_-]{43}$/),
  'random-string': (s) => everyLine(s.text, 5, /^[A-Za-z0-9]{24}$/),
  'pin-generator': (s) => everyLine(s.text, 5, /^\d{6}$/),
  'password-generator': (s) =>
    everyLine(s.text, 5, /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{24}$/),
  'passphrase-generator': (s) => {
    const words = s.text.split('-');
    assert.equal(words.length, 7);
    assert.ok(words.every((word) => wordlist.includes(word)));
  },
  'uuid-generator': (s) => everyLine(s.text, 5, uuid4),
  'nanoid-generator': (s) => everyLine(s.text, 5, /^[A-Za-z0-9_-]{21}$/),
  'dice-roller': (s) => {
    const faces = s.text.split(', ').map(Number);
    assert.equal(faces.length, 2);
    assert.ok(faces.every((n) => Number.isInteger(n) && n >= 1 && n <= 6));
    assert.equal(Number(s.stats.Total), faces[0] + faces[1]);
  },
  'color-extractor': (s) => checkPalette(s.text),
  'image-palette': (s) => checkPalette(s.text),
  'palette-generator': (s) => {
    everyLine(s.text, 5, /^#[a-f0-9]{6}$/);
    assert.equal(s.text.split('\n')[2], '#d3f578');
  },
  'image-to-ascii': (s) => {
    const rows = s.text.split('\n');
    assert.equal(rows.length, 27);
    assert.ok(rows.every((row) => row.length === 80));
    assert.notEqual(rows[0], rows.at(-1));
  },
  'image-to-base64': async (s, { fixture }) => {
    assert.ok(s.text.startsWith('data:image/png;base64,'));
    assert.deepEqual(Buffer.from(s.text.split(',')[1], 'base64'), await readFile(join(fixture, 'chart.png')));
  },
  'file-size-analyzer': async (s, { fixture }) => {
    assert.equal(Number(s.stats.Bytes), bytes.length + (await readFile(join(fixture, 'chart.png'))).length);
  },
  'pdf-size-analyzer': async (s, { fixture }) => {
    assert.equal(Number(s.stats.Bytes), (await readFile(join(fixture, 'document.pdf'))).length);
    assert.ok(Number(s.stats['Image bytes']) > 0 && Number(s.stats['Page content bytes']) > 0);
  },
  'pdf-color-space': (s) =>
    assert.ok(
      s.table.some((row) => row.join(' ').includes('DeviceRGB')),
      'The fixture contains a DeviceRGB image',
    ),
  'regex-library': (s) => {
    const regex = new RegExp(s.text);
    assert.ok(regex.test('#12ab90'));
    assert.ok(!regex.test('#xyzwvu'));
  },
  'regex-tester': (s) => {
    const matches = JSON.parse(s.text);
    assert.deepEqual(
      matches.map(({ match, groups }) => [match, ...groups]),
      [
        ['A-123', 'A', '123'],
        ['B-456', 'B', '456'],
      ],
    );
  },
  'regex-match-extractor': (s) => assert.equal(JSON.parse(s.text)[0].match, '123'),
  'regex-splitter': (s) => assert.deepEqual(JSON.parse(s.text), ['item', ', item', ', ', '']),
  'browser-info': async (s, { page }) => {
    const threads = await page.evaluate(() => navigator.hardwareConcurrency);
    assert.equal(Number(s.stats['CPU threads']), threads);
  },
  'csv-chart': async (s, { page }) => {
    assert.deepEqual(s.canvasSize, [720, 340]);
    const barHeights = await page.locator('#result canvas').evaluate((canvas) => {
      const ctx = canvas.getContext('2d');
      return [138, 294, 450, 606].map(
        (x) => ctx.getImageData(x, 40, 1, 245).data.filter((alpha, i) => i % 4 === 3 && alpha >= 128).length,
      );
    });
    [159, 238, 238, 79].forEach((height, i) =>
      assert.ok(Math.abs(barHeights[i] - height) <= 2, `Expected bar height ${height}, got ${barHeights[i]}`),
    );
  },
  'ascii-table': (s) => assert.match(s.text, /\| name \| score \|\n\+-+\+-+\+\n\| Ada  \| 8     \|/),
  'gitignore-generator': (s) => assert.ok(s.text.split('\n').includes('node_modules/')),
  'curl-converter': (s) => assert.match(s.text, /fetch\("https:\/\/example\.test\/data",/),
  'curl-generator': (s) => assert.equal(s.text, "curl -X GET '" + httpHost + "'"),
  'httpie-generator': (s) => assert.equal(s.text, "http GET '" + httpHost + "'"),
  'fetch-generator': (s) => assert.ok(s.text.startsWith('const response = await fetch("' + httpHost + '"')),
  'axios-generator': (s) => assert.ok(s.text.includes('"url": "' + httpHost + '"')),
  'json-escape': (s, { values }) => assert.equal(JSON.parse(s.text), values.input),
  'json-viewer': (s, { values }) => {
    assert.deepEqual(JSON.parse(s.text), JSON.parse(values.input));
    assert.ok(s.content.includes('Array · 2'));
  },
  'lorem-ipsum': (s) => assert.equal(s.text.split('\n\n').length, 3),
  'shuffle-lines': (s) => assert.deepEqual(s.text.split('\n').sort(), messyLines.split('\n').sort()),
  'thread-splitter': (s, { values }) => {
    const posts = s.text.split('\n\n---\n\n');
    assert.ok(posts.length > 1);
    assert.ok(
      posts.every(
        (line, i) =>
          [...line].length <= Number(values.limit) && line.startsWith(i + 1 + '/' + posts.length + ' '),
      ),
    );
    assert.equal(posts.map((line) => line.replace(/^\d+\/\d+ /, '')).join(' '), values.input);
  },
  'encrypt-text': (s, { values }) =>
    assert.equal(decryptFixture(Buffer.from(s.text, 'base64'), values.secret).toString(), values.input),
  'totp-generator': (s) => {
    const window = Math.floor(Date.now() / 30000);
    assert.ok([window - 1, window, window + 1].some((counter) => totp(counter) === s.text));
  },
  'jwt-generator': (s, { values }) => {
    const [header, payload, signature] = s.text.split('.');
    assert.equal(JSON.parse(Buffer.from(header, 'base64url')).alg, 'HS256');
    assert.equal(JSON.parse(Buffer.from(payload, 'base64url')).sub, 'local-user');
    assert.equal(
      signature,
      createHmac('sha256', values.secret)
        .update(header + '.' + payload)
        .digest('base64url'),
    );
  },
  'hex-viewer': (s) => assert.match(s.text, /41 6c 70 68 61 20 66 69 78 74 75 72 65 0a/),
  'file-inspector': (s) => assert.match(s.text, /41 6c 70 68 61 20 66 69 78 74 75 72 65 0a/),
  'pdf-viewer': (s) => assert.deepEqual(s.canvasSize, [450, 338]),
  'pdf-presentation': (s) => assert.deepEqual(s.canvasSize, [450, 338]),
  'pdf-structure': (s) => assert.ok(Number(s.stats.Objects) > 10),
  'video-inspector': (s) =>
    assert.ok(s.table.some((row) => row.includes('h264') && row.includes('640 × 360'))),
};
function everyLine(value, length, pattern) {
  const lines = value.split('\n');
  assert.equal(lines.length, length);
  for (const line of lines) assert.match(line, pattern);
}
function checkPalette(value) {
  everyLine(value, 4, /^#[a-f0-9]{6}$/);
  const colours = value.split('\n').map((hex) => Number.parseInt(hex.slice(1), 16));
  assert.equal(new Set(colours).size, 4);
  assert.ok(colours.every((rgb) => ((rgb >> 8) & 255) >= 0x38 && (rgb & 255) >= 0x25));
}
function totp(value) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(value));
  const mac = createHmac('sha1', '12345678901234567890').update(counter).digest();
  return String((mac.readUInt32BE(mac.at(-1) & 15) & 0x7fffffff) % 1000000).padStart(6, '0');
}
export function decryptFixture(data, secret) {
  const header = Buffer.from('LocalKit\0v1\0');
  assert.deepEqual(data.subarray(0, header.length), header);
  const saltAt = header.length;
  const nonceAt = saltAt + 16;
  const ciphertextAt = nonceAt + 12;
  const key = scryptSync(secret, data.subarray(saltAt, nonceAt), 32, {
    N: 32768,
    r: 8,
    p: 3,
    maxmem: 64 * 1024 * 1024,
  });
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(nonceAt, ciphertextAt));
  decipher.setAAD(header);
  decipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([decipher.update(data.subarray(ciphertextAt, -16)), decipher.final()]);
}
export function assertValue(actual, wanted, label) {
  if (wanted instanceof RegExp) {
    assert.match(String(actual), wanted, label);
  } else if (typeof wanted === 'number') {
    // LocalKit rounds displayed floating point results to 12 significant digits.
    assert.ok(
      actual != null && Math.abs(Number(actual) - wanted) <= Math.max(1e-11, Math.abs(wanted) * 1e-10),
      `${label}: expected ${wanted}, got ${actual}`,
    );
  } else assert.equal(actual, wanted, label);
}
export async function verifyScreen(id, summary, context) {
  const result = exactText[id] ?? stats[id];
  let checked = false;
  if (typeof result === 'string' || result instanceof RegExp) {
    assertValue(summary.text, result, id);
    checked = true;
  } else if (result) {
    for (const [key, value] of Object.entries(result))
      assertValue(summary.stats[key], value, id + ' / ' + key);
    checked = true;
  }
  if (tables[id]) {
    for (const row of tables[id])
      assert.ok(
        summary.table.some((actual) => JSON.stringify(actual) === JSON.stringify(row)),
        id + ' missing row ' + JSON.stringify(row) + ' in ' + JSON.stringify(summary.table).slice(0, 480),
      );
    checked = true;
  }
  if (properties[id]) {
    await properties[id](summary, context);
    checked = true;
  }
  return checked;
}
