// Developer tools. Values from the RFCs and specifications named here, from node:crypto and from Python's zlib.
import assert from 'node:assert/strict';
import { STATUS_CODES } from 'node:http';
import { isIPv6 } from 'node:net';
import { atRunTime, defaultExport, json, madeInRun, readIni, yaml } from '../compare.mjs';

const jsonRecords = [
  { name: 'Ada', score: 8 },
  { name: 'Lin', score: 12 },
];
const crockford = (text) => [...text].reduce((sum, letter) => sum * 32 + '0123456789ABCDEFGHJKMNPQRSTVWXYZ'.indexOf(letter), 0);
const patched = 'alpha\nbravo two\ncharlie\n';
const prettier = {
  printWidth: 100,
  tabWidth: 2,
  useTabs: false,
  semi: true,
  singleQuote: false,
  trailingComma: 'all',
  bracketSpacing: true,
  arrowParens: 'always',
};
const generated = ({ text, files }) => assert.equal(text.trim(), files[0].bytes.toString().trim());
const metaTags = [
  '<meta name="description" content="A short summary of this page.">',
  '<meta property="og:description" content="A short summary of this page.">',
  '<meta name="twitter:description" content="A short summary of this page.">',
  '<link rel="canonical" href="https://example.com/">',
  '<meta property="og:url" content="https://example.com/">',
  '<meta property="og:image" content="https://example.com/og.png">',
  '<meta name="twitter:image" content="https://example.com/og.png">',
  '<meta property="og:type" content="website">',
  '<meta name="twitter:card" content="summary_large_image">',
];
const website = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'LocalKit',
  description: 'Keep your data yours.',
  url: 'https://example.com/',
};
const sampleApp = (html) => ({ preview, files }) => {
  const style = '<style>body { font-family: system-ui; padding: 2rem; }\nh1 { color: #416c20; }</style>';
  // The page loads nothing from anywhere.
  const policy = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'";
  assert.equal(files[0].bytes.toString().trim(), `<!doctype html>\n<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${policy}">\n${style}\n${html}`);
  for (const part of [style, html]) assert.ok(preview.includes(part), 'The preview shows another page');
};
// The next times after `now` at which a rule for "minute hour * * 1-5" applies, in local time.
function weekdayRuns(now, minute, hour, count) {
  const runs = [];
  const at = new Date(now);
  at.setHours(hour, minute, 0, 0);
  if (at <= now) at.setDate(at.getDate() + 1);
  for (; runs.length < count; at.setDate(at.getDate() + 1)) if (at.getDay() % 6) runs.push(new Date(at));
  return runs;
}

const snippet = (address) => ({
  async text(text) {
    const sent = [];
    const shown = [];
    const send = (url, options) => sent.push(typeof url === 'string' ? { url, ...options } : url) && { data: 'the answer', text: async () => 'the answer' };
    await new (async () => {}).constructor('fetch', 'axios', 'console', text)(send, send, { log: (value) => shown.push(value) });
    assert.deepEqual([sent, shown], [[{ url: address, method: 'GET' }], ['the answer']]);
  },
});

// The list has further entries, but these are among them, each one once.
const holds = (table, rows) => { for (const row of rows) assert.deepEqual(table.filter(([name]) => name === row[0]), [row]); };

export const exact = {
  'openapi-explorer': {
    stats: { Title: 'Items API', Version: '1.2.0', Endpoints: '3' },
    table: [['GET', '/items', 'List items', 'listItems'], ['POST', '/items', 'Create an item', 'createItem'], ['GET', '/items/{id}', 'Get one item', 'getItem']],
  },
  'mermaid-studio': {
    // The first line has a random id, the middle is the style sheet of the drawing.
    varies: [/^diagram\.svg, (line 1:|capital letters$)/],
    check({ files, html }) {
      const svg = files[0].bytes.toString();
      const words = (text) => text.replaceAll(/<style[\s\S]*?<\/style>|<title[\s\S]*?<\/title>/g, '').replaceAll(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ');
      for (const [name, drawn] of [['export', svg], ['page', html]])
        for (const label of ['Files', 'Valid?', 'Process', 'Report error', 'yes', 'no']) assert.ok(words(drawn).includes(label), `The label "${label}" is missing in the ${name}`);
      // One arrow to the question, two from it
      assert.equal(svg.match(/marker-end=/g).length, 3);
      const place = (word) => Number(svg.match(new RegExp(`<g[^>]*id="[^"]*flowchart-${word}-[^>]*transform="translate\\(([\\d.]+)`))[1]);
      assert.ok(place('A') < place('B') && place('B') < place('C'), 'The parts stand from left to right');
    },
  },
  'dot-diagram': {
    async check({ files, html }, { values }) {
      const svg = files[0].bytes.toString();
      // The same engine draws the same sample here: every element with its attributes and its text.
      const elements = (text) =>
        [...text.replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>/g, '').replace(/<([\w:]+)([^>]*)\/>/g, '<$1$2></$1>').matchAll(/<(\/?[\w:]+)([^>]*?)\/?>([^<]*)/g)].map(([, tag, attributes, words]) =>
          [tag, [...attributes.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, name, value]) => `${name}=${value}`).sort(), words.replaceAll('&#45;', '-').trim()]);
      const { instance } = await import('@viz-js/viz');
      assert.deepEqual(elements(svg), elements((await instance()).renderString(values.input, { format: 'svg' })), 'Not what Graphviz draws');
      const titles = (text) => [...text.matchAll(/<title>([^<]*)<\/title>/g)].map((match) => match[1].replaceAll('&#45;', '-').replaceAll('&gt;', '>'));
      const wanted = ['G', 'files', 'files->validate', 'process', 'report', 'validate', 'validate->process', 'validate->report'];
      assert.deepEqual(titles(svg).sort(), wanted);
      assert.deepEqual(titles(html).sort(), wanted, 'The page shows another diagram');
      assert.match(svg, />errors</);
      const place = (word) => Number(svg.match(new RegExp(`<title>${word}</title>[\\s\\S]*?cx="([\\d.]+)"`))[1]);
      assert.ok(place('files') < place('validate') && place('validate') < place('process'), 'rankdir=LR: from left to right');
    },
  },
  'regex-tester': {
    stats: { Matches: '2' },
    json: [
      { index: 6, match: 'A-123', groups: ['A', '123'] },
      { index: 13, match: 'B-456', groups: ['B', '456'] },
    ],
  },
  'regex-library': {
    text(text) {
      const found = '#000 #fff #AbC #12ab90 #A1B2C3 #999999 #12 #abcd #12345 #ggg abc #1234567'.match(new RegExp(text, 'g'));
      assert.deepEqual(found, ['#000', '#fff', '#AbC', '#12ab90', '#A1B2C3', '#999999']);
      for (const digit of '0123456789abcdefABCDEF') for (const length of [3, 6]) assert.equal('#'.padEnd(length + 1, digit).match(text)?.[0].length, length + 1, digit);
    },
  },
  'regex-match-extractor': { stats: { Matches: '1' }, text: json([{ index: 7, match: '123', groups: [] }]) },
  'cron-helper': { stats: { 'Day of month': 'Every value', Month: 'Every value' }, text: '0 8 * * 1-5' },
  'url-parser': { stats: { Port: 'Default' }, table: [['original', 'a'], ['utm_source', 'fixture']] },
  'github-url-parser': {
    lines: [
      'Clone: https://github.com/example/fixture.git',
      'Archive: https://github.com/example/fixture/archive/main.zip',
      'Raw: https://raw.githubusercontent.com/example/fixture/main/readme.md',
    ],
  },
  'har-viewer': {
    stats: { Requests: '2', Shown: '2', Errors: '1', 'Total time (ms)': '272' },
    table: [
      ['GET', 'https://example.local/api/items', '200', 'application/json', '512', '42'],
      ['POST', 'https://example.local/api/items', '500', 'text/html', '96', '230'],
    ],
  },
  'cookie-inspector': {
    stats: { Cookies: '3', 'With issues': '2' },
    table: [
      ['session', 'example.local', '/', 'Yes', 'Yes', 'Lax', 'Session', 'None'],
      ['prefs', '—', '/', 'No', 'No', '—', 'Session', 'No Secure, No HttpOnly, No SameSite'],
      ['legacy', '—', '—', 'No', 'No', '—', 'Wed, 01 Jan 2020 00:00:00 GMT', /No Secure, No HttpOnly, No SameSite/],
    ],
    text: 'prefs: No Secure, No HttpOnly, No SameSite\nlegacy: No Secure, No HttpOnly, No SameSite',
  },
  // The key and its thumbprint are the example of RFC 7638, section 3.1.
  'jwks-viewer': {
    stats: { Keys: '1' },
    table: [['local-1', 'RSA', 'sig', 'RS256', 'NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs']],
  },
  'lockfile-analyzer': {
    stats: { Packages: '2', Licenses: '1', 'Lockfile version': '3' },
    table: [
      ['lodash', '4.17.21', 'MIT'],
      ['react', '18.3.1', 'MIT'],
    ],
    text: 'Licenses seen: MIT',
    files: {
      'licenses.csv': (bytes) =>
        assert.deepEqual(bytes.toString().trim().split(/\r?\n/).slice(1).map((line) => line.replaceAll('"', '')), ['lodash,4.17.21,MIT', 'react,18.3.1,MIT']),
    },
  },
  'changelog-generator': {
    stats: { Commits: '3', Sections: '3' },
    lines: ['### Added', '- **auth:** add passkey sign-in', '### Changed', '- write README', '### Fixed', '- **api:** stop retry storm'],
  },
  'graphql-formatter': {
    text: 'query GetUser($id: ID!) {\n  user(id: $id) {\n    id\n    name\n    email\n    friends {\n      name\n    }\n  }\n}\n',
  },
  'hmac-signer': {
    input: { input: 'what do ya want for nothing?', secret: 'Jefe', files: undefined },
    stats: { Algorithm: 'HMAC-SHA-256', 'Digest bytes': '32' },
    // RFC 4231, test case 2
    text: '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
  },
  'crc32-tool': {
    input: { input: '123456789' },
    // The usual check value of CRC-32: zlib.crc32(b'123456789')
    stats: { Algorithm: 'CRC-32', Bytes: '9', Value: '3421780262', Hex: 'cbf43926', Signed: '-873187034' },
    text: 'cbf43926',
  },
  'hash-identifier': {
    check({ table }, { values }) {
      const given = values.input.split('\n').map((line) => line.trim()).filter(Boolean);
      assert.deepEqual(table, [
        ['MD5 (or another 128-bit hash)', '32', 'Broken for security use.'],
        ['bcrypt', '60', 'Password hashing.'],
        ['SHA-256 (or SHA3-256 / BLAKE2s)', '64', ''],
        ['UUID', '36', 'An identifier, not a hash.'],
      ].map((row, i) => [given[i].slice(0, 12) + '…' + given[i].slice(-6), ...row]));
    },
  },
  // 1724551110459040978 >> 22 = 411165025343, plus the epoch 1288834974657
  // Every part is another number, so that bits read from the wrong place show.
  'snowflake-decoder': [
    {
      input: { input: '1724551110459040978', layout: 'Twitter/X' },
      stats: { Timestamp: '2023-11-14T22:13:20.000Z', 'Datacenter ID': '21', 'Worker ID': '10', Sequence: '1234' },
    },
    {
      input: { input: '1174109841001194706', layout: 'Discord' },
      stats: { Timestamp: '2023-11-14T22:13:20.000Z', 'Worker ID': '21', 'Process ID': '10', Increment: '1234' },
    },
    // The example in the Discord documentation
    {
      input: { input: '175928847299117063', layout: 'Discord' },
      stats: { Timestamp: '2016-04-30T11:18:25.796Z', 'Worker ID': '1', 'Process ID': '0', Increment: '7' },
    },
    {
      input: { input: '1724551110459040978', layout: 'Custom epoch', epoch: 1000000000000 },
      stats: { Timestamp: '2014-09-19T22:17:05.343Z', 'Datacenter ID': '21', 'Worker ID': '10', Sequence: '1234' },
    },
  ],
  'ulid-generator': {
    varies: ['text'],
    check({ stats, text }, tools) {
      const lines = text.split('\n');
      assert.equal(new Set(lines).size, 5);
      const used = Date.parse(stats['Timestamp used']);
      madeInRun(used, tools);
      for (const line of lines) {
        assert.match(line, /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
        assert.equal(crockford(line.slice(0, 10)), used);
      }
    },
  },
  // draft-msporny-base58, test vector 1
  'base58-codec': { input: { input: 'Hello World!' }, stats: { Bytes: '12' }, text: '2NEpo7TZRRrLZSi2U' },
  // BIP 173: "abcdef1qpzry9x8gf2tvdw0s3jn54khce6mua7lmqqqxw" holds the values 0 to 31
  'bech32-decoder': {
    input: { input: 'abcdef1qpzry9x8gf2tvdw0s3jn54khce6mua7lmqqqxw' },
    stats: { HRP: 'abcdef', Variant: 'Bech32', 'Payload bytes': '20', Hex: '00443214c74254b635cf84653a56d7c675be77df' },
    // These bytes are no text in UTF-8.
    text: '(binary data)',
  },
  // base64.a85encode(b'Hello, World!')
  'base85-codec': { text: '<~87cURD_*#4DfTZ)+T~>' },
  'punycode-converter': { stats: { Domains: '1' }, text: 'xn--mnchen-3ya.de' },
  'confusables-checker': {
    stats: { 'Confusable characters': '1', 'Invisible characters': '0', 'Mixed-script words': '1' },
    table: [['7', 'а', 'U+0430', 'Cyrillic', 'Looks like "a"']],
    text: 'Mixed-script words:\n- p\u0430ypal (Latin, Cyrillic)\n\nSkeleton (look-alikes folded to Latin):\nVisit paypal.example and paypal.example today.',
  },
  'css-specificity': {
    stats: { Selectors: '2', Highest: '#nav .item:hover > a[href^="/"]' },
    table: [
      ['#nav .item:hover > a[href^="/"]', '1', '3', '1', '1-3-1'],
      ['ul li.active::before', '0', '1', '3', '0-1-3'],
    ],
  },
  'tailwind-sorter': {
    stats: { Classes: '8', Conflicts: '2' },
    check({ table, text }) {
      assert.deepEqual(table.map((row) => row[1]), ['mt-4, mt-2', 'p-2, p-4']);
      assert.match(table[0][0], /^margin/);
      assert.match(table[1][0], /^padding/);
      // Tailwind's own sorter: margin, display, alignment, padding, colour, and the class with a variant last
      assert.equal(text, 'mt-2 mt-4 flex items-center p-2 p-4 text-white hover:bg-red-500');
    },
  },
  'package-json-editor': {
    stats: { Name: 'app', Version: '1.0.0', Packages: '2', Scripts: '2', Type: 'module' },
    table: [
      ['Dependency', 'react', '^18.3.1'],
      ['Dev dependency', 'vite', '^5.0.0'],
    ],
    text: 'Scripts:\n- dev: vite\n- test: node --test',
  },
  'prettier-config-builder': {
    text: json(prettier),
    async check({ files }, { save }) {
      assert.deepEqual(JSON.parse(files[0].bytes), prettier);
      assert.deepEqual(await defaultExport(await save('prettier.config.mjs', files[1].bytes)), prettier);
    },
  },
  'editorconfig-generator': {
    text: (text) =>
      assert.deepEqual(readIni(text), {
        '': { root: 'true' },
        '*': {
          charset: 'utf-8',
          end_of_line: 'lf',
          indent_style: 'space',
          indent_size: '2',
          insert_final_newline: 'true',
          trim_trailing_whitespace: 'true',
        },
      }),
  },
  'regex-generator': {
    stats: { Positives: '3', 'Positives matched': '3', 'Negatives matched (bad)': '0' },
    text(text) {
      const pattern = new RegExp(text);
      for (const sample of ['alpha-123', 'alpha-456', 'beta-789']) assert.ok(pattern.test(sample), sample);
      assert.ok(!pattern.test('alpha-beta'));
    },
  },
  'regex-explainer': {
    stats: { Groups: '3', Alternations: '1', Quantifiers: '2' },
    table: [
      ['^', 'Start of string (or line in multiline mode)'],
      ['(', 'Capturing group 1'],
      ['\\w', 'word character [A-Za-z0-9_]'],
      ['+', 'One or more of the previous token'],
      [')', 'End of group'],
      ['@', 'Literal "@"'],
      ['(', 'Capturing group 2'],
      ['[\\w.]', 'Character class \\w.'],
      ['+', 'One or more of the previous token'],
      [')', 'End of group'],
      ['\\.', 'Literal "."'],
      ['(', 'Capturing group 3'],
      ...[...'com'].map((letter) => [letter, `Literal "${letter}"`]),
      ['|', 'Alternation: match the left or right side'],
      ...[...'org'].map((letter) => [letter, `Literal "${letter}"`]),
      [')', 'End of group'],
      ['$', 'End of string (or line in multiline mode)'],
    ],
  },
  'cron-systemd-translator': { text: /^Mon \*-\*-\* 0?3:30(:00)?$/ },
  'git-command-builder': { text: 'git switch -c feat/new-thing' },
  'wasm-inspector': {
    stats: { Sections: '6', Types: '2', Imports: '1', Functions: '1', Exports: '2', Memories: '1', Globals: '0' },
    table: [
      ['main', 'func', '1'],
      ['memory', 'memory', '0'],
    ],
    lines: ['type 0: (i32) -> ()', 'type 1: () -> (i32)', 'import env.log (func, type 0)'],
  },
  'diff-checker': { stats: { Added: '1', Removed: '1' }, text: 'alpha\nold line\nnew line' },
  'hash-generator': { stats: { Algorithm: 'SHA-256' } },
  'user-agent': { stats: { Browser: 'Firefox/127.0', Platform: /Linux x86_64/ }, text: /^Mozilla\/5\.0 \(X11; Linux x86_64; rv:127\.0\) Gecko\/20100101 Firefox\/127\.0$/ },
  'json-sort-keys': { text: json(jsonRecords) },
  'json-flatten': { text: json({ '0.name': 'Ada', '0.score': 8, '1.name': 'Lin', '1.score': 12 }) },
  'json-unflatten': { text: json({ a: { b: 1 }, list: ['x', 'y'] }) },
  'mock-data-generator': { check: generated },
  'mock-json': { check: generated },
  'mock-csv': {
    check: ({ text, table }) => assert.equal(table.map((row) => row.join(',')).join('\n'), text.trim().split('\n').slice(1).join('\n')),
  },
  'html-playground': { check: sampleApp('<h1>Hello from LocalKit</h1>\n<p id="message">Edit this preview.</p>') },
  'css-playground': { check: sampleApp('<h1>LocalKit</h1>\n<p>Preview styles on this sample markup.</p>') },
  'patch-applier': { stats: { Hunks: '1', Added: '1', Removed: '1' }, text: patched, files: { 'file.txt': patched } },
  'patch-viewer': {
    stats: { Hunks: '1', Added: '1', Removed: '1' },
    table: [
      ['+', 'bravo two'],
      ['-', 'bravo'],
    ],
    text: patched,
  },
  'ascii-art': {
    input: { input: 'LL' },
    text(text) {
      const column = '█  ';
      assert.deepEqual(text.split('\n').map((line) => line.trimEnd()), [...Array(4).fill((column + ' ' + column).trimEnd()), '███ ███']);
    },
  },
  // RFC 7617. The length is "Basic " and the signs of the Base64 text.
  'basic-auth-header': [
    // The password is empty at first.
    {
      stats: { Username: 'user', 'Header length': '14' },
      text: /^Authorization: Basic dXNlcjo=\n+curl example:\ncurl -H "Authorization: Basic dXNlcjo=" https:\/\/example\.com$/,
    },
    {
      input: { password: 'secret' },
      stats: { Username: 'user', 'Header length': '22' },
      text: /^Authorization: Basic dXNlcjpzZWNyZXQ=\n+curl example:\ncurl -H "Authorization: Basic dXNlcjpzZWNyZXQ=" https:\/\/example\.com$/,
    },
  ],
  'crontab-generator': {
    stats: { Expression: '0 9 * * 1-5' },
    lines: ['Expression: 0 9 * * 1-5', 'Next runs:'],
    check: ({ stats, text }, tools) =>
      atRunTime(tools, (now) => {
        const runs = weekdayRuns(now, 0, 9, 5);
        const [day, month, year, hour, minute, second] = stats['Next run'].match(/\d+/g).map(Number);
        assert.deepEqual(new Date(year, month - 1, day, hour, minute, second), runs[0]);
        // toDateString() gives "Mon Dec 28 2026". British English writes September with four letters, and "at" before the time on Apple's devices.
        const wanted = runs.map((time) => time.toDateString().replace(/(\w+) (\w+) (\d+) (\d+)/, '- $1, $3 $2 $4, 09:00'));
        assert.deepEqual(text.replaceAll('Sept', 'Sep').replaceAll(' at ', ', ').split('\n').slice(3), wanted);
      }),
  },
  'device-information': {
    async check({ stats, text }, { page }) {
      const actual = await page.evaluate(() => [navigator.userAgent, `${innerWidth}×${innerHeight}`, String(navigator.hardwareConcurrency)]);
      assert.deepEqual([stats['User agent'], stats.Viewport, stats['CPU cores']], actual);
      assert.equal(text, Object.entries(stats).map((entry) => entry.join(': ')).join('\n'));
    },
  },
  'email-normalizer': { stats: { Addresses: '2' }, text: 'FirstLast@gmail.com\nUSER@example.com' },
  'eta-calculator': {
    stats: { 'Travel time': '1h 30m', 'Distance (km)': '120' },
    check({ stats, text }, { since }) {
      const [day, month, year, hour, minute] = stats.Arrival.match(/\d+/g).map(Number);
      const arrival = new Date(year, month - 1, day, hour, minute);
      madeInRun(arrival - 90 * 60000, { since }, 60000);
      const [weekday, name] = [{ weekday: 'short' }, { month: 'short' }].map((part) => arrival.toLocaleDateString('en-GB', part));
      const [date, ...clock] = [day, hour, minute].map((part) => String(part).padStart(2, '0'));
      // Some versions of a browser write "Sat, 26 Dec" and "26 Dec at 08:19".
      assert.equal(text.replace(' at ', ', ').replace(/(Arrival: \p{L}+),/u, '$1'), `Travel time: 1h 30m\nArrival: ${weekday} ${date} ${name}, ${clock.join(':')}`);
    },
  },
  'iban-validator': {
    stats: { Length: '22' },
    lines: ['DE89 3704 0044 0532 0130 00', 'Country: DE', 'Check digits: 89', 'BBAN: 370400440532013000', 'Length: 22 (expected 22 for DE)', 'Mod-97: valid'],
  },
  'ipv4-range-expander': {
    stats: { Addresses: '4', First: '192.168.1.0', Last: '192.168.1.3' },
    text: '192.168.1.0\n192.168.1.1\n192.168.1.2\n192.168.1.3',
  },
  'ipv6-ula-generator': {
    stats: { Generated: '5', 'Prefix length': '/48', Range: 'fd00::/8' },
    // Random numbers. RFC 4193: fd, 40 random bits, 16 bits for the subnet. Each address has other random bits.
    varies: ['text'],
    text(text) {
      const lines = text.split('\n');
      assert.equal(lines.length, 5);
      assert.equal(new Set(lines.map((line) => line.split(':').slice(0, 3).join(':'))).size, 5, 'Different networks');
      for (const line of lines) assert.ok(isIPv6(line) && /^fd[0-9a-f]{2}:/.test(line), line + ' is no unique local address');
    },
  },
  'math-evaluator': { text: '(1.25 + 2.75) * 3 ^ 2 - sqrt(16) = 32' },
  'meta-tag-generator': { text: (text) => assert.deepEqual(text.trim().split('\n').sort(), [...metaTags].sort()) },
  'og-schemas': {
    text: (text) => assert.deepEqual(JSON.parse(text.match(/^<script type="application\/ld\+json">([\s\S]*)<\/script>\s*$/)[1]), website),
    // The file has the data without the script element.
    check: ({ files }) => assert.deepEqual(JSON.parse(files[0].bytes), website),
  },
  'safelink-decoder': { stats: { Final: 'https://example.com/page' }, check: ({ text }, { values }) => assert.equal(text, values.input + '\n→ https://example.com/page') },
  'xml-to-json': { text: json({ person: { '@id': '1', name: 'Ada', tags: { tag: ['x', 'y'] } } }) },
  'json-to-xml': { text: /^<\?xml version="1\.0" encoding="UTF-8"\?>\s*<person id="1">\s*<name>Ada<\/name>\s*<\/person>\s*$/ },
  'toml-to-yaml': { text: yaml({ owner: { name: 'Ada' } }) },
  'yaml-to-toml': { text: /^port = 8080\s+\[owner\]\s+name = "Ada"\s*$/ },
  'yaml-outline': {
    text: 'server\n  host: example.com\n  ports: list (2)\n    [0] 80\n    [1] 443\nusers: list (1)\n  [0]:\n    name: Ada',
  },
  'hexdump-viewer': {
    stats: { Bytes: '15', Lines: '1' },
    text: /^0{8} +48 65 6c 6c 6f 2c 20 68 +65 78 64 75 6d 70 21 +\|Hello, hexdump!\|\s*$/,
  },
  'ksuid-generator': {
    varies: ['text'],
    text(text, tools) {
      const lines = text.split('\n');
      assert.equal(new Set(lines).size, 5);
      const signs = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
      for (const line of lines) {
        assert.match(line, /^[0-9A-Za-z]{27}$/);
        // 20 bytes: seconds since 13 May 2014, 16:53:20 UTC, then 16 random bytes
        const seconds = Number([...line].reduce((sum, sign) => sum * 62n + BigInt(signs.indexOf(sign)), 0n) >> 128n) + 1400000000;
        madeInRun(seconds * 1000, tools);
      }
    },
  },
  // The snippets run: they must send this request and show the answer.
  'curl-converter': snippet('https://example.test/data'),
  'fetch-generator': snippet('https://example.test/path?original=a&utm_source=fixture#fragment'),
  'axios-generator': snippet('https://example.test/path?original=a&utm_source=fixture#fragment'),
  'json-to-typescript': { text: /^export type Result = Array<\{\s*name: string;\s*score: number;\s*\}>;\s*$/ },
  'ascii-table': { text: '+------+-------+\n| name | score |\n+------+-------+\n| Ada  | 8     |\n+------+-------+' },
  'gitignore-generator': {
    text: (text) =>
      assert.deepEqual(text.split('\n').filter(Boolean), ['node_modules/', 'dist/', 'coverage/', '.idea/', '.vscode/', '.DS_Store', 'Thumbs.db', '.env', '.env.local']),
  },
  // The registry of IANA
  'http-status': {
    table: Object.entries({ ...STATUS_CODES, 413: 'Content Too Large', 418: "I'm a teapot", 422: 'Unprocessable Content', 509: undefined }).filter(([, name]) => name),
  },
  // The registry of IANA, RFC 9239 for JavaScript, and audio/wav as browsers name it
  'mime-lookup': {
    check: ({ table }) => holds(table, [
      ['html', 'text/html'],
      ['css', 'text/css'],
      ['js', 'text/javascript'],
      ['json', 'application/json'],
      ['xml', 'application/xml'],
      ['csv', 'text/csv'],
      ['txt', 'text/plain'],
      ['svg', 'image/svg+xml'],
      ['png', 'image/png'],
      ['jpg', 'image/jpeg'],
      ['jpeg', 'image/jpeg'],
      ['gif', 'image/gif'],
      ['webp', 'image/webp'],
      ['avif', 'image/avif'],
      ['pdf', 'application/pdf'],
      ['zip', 'application/zip'],
      ['mp3', 'audio/mpeg'],
      ['wav', 'audio/wav'],
      ['mp4', 'video/mp4'],
      ['webm', 'video/webm'],
      ['wasm', 'application/wasm'],
      ['woff2', 'font/woff2'],
    ]),
  },
  // Names and meaning as in RFC 9110, RFC 9111 and RFC 6265
  'http-headers-reference': {
    check: ({ table }) => holds(table, [
      ['Accept', 'Preferred response media types'],
      ['Authorization', 'Request credentials'],
      ['Cache-Control', 'Caching directives'],
      ['Content-Type', 'Body media type'],
      ['Content-Length', 'Body size in bytes'],
      ['Cookie', 'Request cookies'],
      ['ETag', 'Entity validator'],
      ['If-None-Match', 'Conditional request validator'],
      ['Location', 'Redirect or new resource URL'],
      ['Origin', 'Request origin'],
      ['Referer', 'Referring page'],
      ['Set-Cookie', 'Store a cookie'],
      ['User-Agent', 'Client description'],
      ['Vary', 'Cache key dimensions'],
    ]),
  },
  'git-commands': {
    check: ({ table }) => holds(table, [
      ['git status --short', 'Show working tree changes'],
      ['git log --oneline --graph', 'Inspect history'],
      ['git diff --staged', 'Review staged changes'],
      ['git switch -c <branch>', 'Create and switch to a branch'],
      ['git restore --staged <file>', 'Unstage a file'],
      ['git revert <commit>', 'Record an inverse commit'],
      ['git fetch --prune', 'Refresh remote-tracking branches'],
      ['git stash push -u', 'Temporarily store changes'],
      ['git bisect start', 'Start narrowing down a regression'],
    ]),
  },
  'browser-info': {
    async check({ stats }, { page }) {
      assert.deepEqual(
        stats,
        await page.evaluate(() => ({
          Browser: navigator.userAgent,
          Languages: navigator.languages.join(', '),
          Platform: navigator.platform,
          'CPU threads': String(navigator.hardwareConcurrency),
          'Screen size': `${screen.width} × ${screen.height}`,
          'Secure context': String(isSecureContext),
          'Time zone': Intl.DateTimeFormat().resolvedOptions().timeZone,
        })),
      );
    },
  },
  // 192 × 2^24 + 168 × 2^16 + 1 × 2^8 + 1
  'ip-converter': [
    { stats: { Address: '192.168.1.1', Expanded: '192.168.1.1', Decimal: '3232235777', Hexadecimal: 'c0a80101' } },
    { input: { input: '2001:db8::1' }, stats: { Expanded: '2001:db8:0:0:0:0:0:1', Hexadecimal: '20010db8000000000000000000000001', Decimal: '42540766411282592856903984951653826561' } },
  ],
  ...Object.fromEntries(['timestamp-converter', 'unix-timestamp', 'iso-8601-formatter'].map((id) => [id, {
    // The same moment in the time and the language of this computer
    check: async ({ stats }, { page }) => assert.equal(stats.Local, await page.evaluate(() => new Date(1704067200000).toLocaleString())),
  }])),
  // In the order of the address, repeated names stay apart.
  'query-string-parser': { input: { input: 'search=blue+sky&page=2&page=1&empty=&a=%C3%A9' }, table: [['search', 'blue sky'], ['page', '2'], ['page', '1'], ['empty', ''], ['a', 'é']] },
  // downloads.mjs compares the bars, and the shapes of the letters and digits with each other.
  ...Object.fromEntries(['barcode-generator', 'ean-barcode', 'upc-barcode'].map((id) => [id, { varies: [/<path d=/] }])),
};
