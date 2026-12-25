// Text tools. Counts and Unicode forms from Python, other texts worked out by hand.
import assert from 'node:assert/strict';
import { readEntries } from '../images.mjs';
import { paperLines, yaml } from '../compare.mjs';

const letter = 'alpha\nold line\nnew line';
const body = /<h1[^>]*>Local title<\/h1>\s*<h2[^>]*>Subheading<\/h2>\s*<p><a href="https:\/\/example\.test\/"[^>]*>Example<\/a> and <strong>bold<\/strong>\.<\/p>/;
// The middle of the exported page is its style sheet, which is the tool's own choice.
const ownStyle = /^document\.html, capital letters$/;
const page = ({ html, files }) => {
  assert.match(html, body);
  const file = files[0].bytes.toString();
  assert.match(file, body);
  assert.match(file, /<title>Local title<\/title>/);
  assert.match(file, /^<!doctype html>\s*<html[^>]*>\s*<head>\s*<meta charset="utf-8">\s*<meta name="viewport" content="width=device-width, initial-scale=1(\.0)?">[\s\S]*<\/head>\s*<body>[\s\S]*<\/body>\s*<\/html>\s*$/i);
};
// 'One two. Three four!\n\nFive?' and a text of 2000 words, read at 200 to 250 words in a minute and spoken at 120 to 150
const counted = (labels) => {
  const all = { Words: '5', Characters: '27', 'Without spaces': '22', Sentences: '3', Paragraphs: '2', Lines: '3', Bytes: '27', 'Reading time': '1 min', 'Speaking time': '1 min' };
  return [
    { stats: Object.fromEntries(labels.map((label) => [label, all[label]])) },
    {
      input: { input: 'word '.repeat(1999) + 'word.' },
      stats: { Words: '2000' },
      varies: ['Reading time', 'Speaking time'],
      check({ stats }) {
        for (const [label, least, most] of [['Reading time', 8, 10], ['Speaking time', 14, 17]])
          if (labels.includes(label)) assert.ok(Number(stats[label].match(/^(\d+) min$/)?.[1]) >= least && Number.parseInt(stats[label]) <= most, `${label} of 2000 words: ${stats[label]}`);
      },
    },
  ];
};
const words = 'The cat sat on the mat. The dog ran to the red barn.';
const report = 'Cats sleep all day. Dogs run in the park. Cats and dogs eat fish. Birds sing.';
const paragraphs = async (bytes) => {
  const document = (await readEntries(bytes)).get('word/document.xml').toString();
  return [...document.matchAll(/<w:p>.*?<\/w:p>/g)].map(([paragraph]) => ({
    text: [...paragraph.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((run) => run[1]).join(''),
    bold: [...paragraph.matchAll(/<w:r><w:rPr>(?:(?!<\/w:r>).)*<w:b\/>.*?<w:t[^>]*>([^<]*)<\/w:t>/g)].map((run) => run[1]).join(''),
    style: paragraph.match(/<w:pStyle w:val="([^"]+)"/)?.[1],
  }));
};

export const exact = {
  'markdown-editor': { check: page, varies: [ownStyle] },
  'markdown-preview': { check: page, varies: [ownStyle] },
  'markdown-to-html': {
    check: page,
    varies: [ownStyle],
    text: /^<h1 id="local-title">Local title<\/h1>\s*<h2 id="subheading">Subheading<\/h2>\s*<p><a href="https:\/\/example\.test\/">Example<\/a> and <strong>bold<\/strong>\.<\/p>\s*$/,
  },
  'text-diff': { stats: { Added: '1', Removed: '1' }, text: letter },
  'markdown-diff': { stats: { Added: '1', Removed: '1' }, text: letter },
  'extract-dates': { stats: { 'Dates found': '2' }, table: [['2026-01-05', '1'], ['12/03/2026', '1']], text: '2026-01-05\n12/03/2026' },
  'extract-ips': {
    stats: { 'Addresses found': '3' },
    table: [['192.168.1.20', '1'], ['8.8.8.8', '1'], ['fe80::1', '1']],
    text: '192.168.1.20\n8.8.8.8\nfe80::1',
  },
  'extract-mac-addresses': {
    input: { input: 'a 00:11:22:33:44:55 b AA-BB-CC-DD-EE-FF c 00:11:22:33:44:55 d 00:11:22:33:44' },
    stats: { 'MAC addresses found': '2' },
    table: [['00:11:22:33:44:55', '2'], ['AA-BB-CC-DD-EE-FF', '1']],
    text: '00:11:22:33:44:55\nAA-BB-CC-DD-EE-FF',
  },
  'extract-uuids': {
    stats: { 'UUIDs found': '1' },
    table: [['550e8400-e29b-41d4-a716-446655440000', '1']],
    text: '550e8400-e29b-41d4-a716-446655440000',
  },
  'extract-hex-colors': { stats: { 'Colors found': '2' }, table: [['#d3f578', '1'], ['#7c5cff', '1']], text: '#d3f578\n#7c5cff' },
  'character-metrics': {
    input: { input: 'Ada 👩‍👩‍👧 naïve\nx' },
    stats: { Graphemes: '13', 'Code points': '17', 'UTF-16 units': '20', 'UTF-8 bytes': '31', Words: '3', Lines: '2', 'Surrogate pairs': '3' },
  },
  'invisible-char-inspector': { input: { input: 'pay\u200bpal' }, stats: { Characters: '7', Invisible: '1' }, table: [['3', 'U+200B', 'Zero width space', /Format/]], text: 'paypal' },
  'unicode-normalizer': {
    input: { input: 'é ﬁ x²' },
    stats: { Input: '6' },
    table: [['NFC', '6', 'Same as input'], ['NFD', '7', 'Different'], ['NFKC', '7', 'Different'], ['NFKD', '8', 'Different']],
    text: 'NFC:\né ﬁ x²\n\nNFD:\ne\u0301 ﬁ x²\n\nNFKC:\né fi x2\n\nNFKD:\ne\u0301 fi x2',
  },
  'readability-scorer': {
    input: { input: words },
    // 13 words of one syllable in 2 sentences, put into the published formulas
    stats: {
      Words: '13',
      Sentences: '2',
      Syllables: '13',
      'Words per sentence': '6.5',
      'Syllables per word': '1',
      'Flesch reading ease': '115.6',
      'Flesch-Kincaid grade': '-1.3',
      'Gunning fog': '2.6',
    },
  },
  'text-summarizer': {
    input: { input: report, count: 2 },
    stats: { Sentences: '4', Kept: '2' },
    text(text) {
      const kept = report.match(/[^.]+\./g).map((sentence) => sentence.trim()).filter((sentence) => text.includes(sentence));
      assert.equal(kept.length, 2);
      assert.equal(text, kept.join(' '));
      assert.ok(kept.includes('Cats and dogs eat fish.'));
    },
  },
  'keyword-extractor': { input: { input: 'apple pear apple plum pear apple' }, stats: { Terms: '3' }, table: [['apple', '3'], ['pear', '2'], ['plum', '1']] },
  'bulk-replace-csv': {
    input: { input: 'LocalKit is fast. Very fast.' },
    stats: { Pairs: '2' },
    table: [['LocalKit', 'LocalKit Pro', '1'], ['fast', 'rapid', '2']],
    text: 'LocalKit Pro is rapid. Very rapid.',
  },
  'braille-translator': { input: { input: 'hello world 123' }, text: '⠓⠑⠇⠇⠕ ⠺⠕⠗⠇⠙ ⠼⠁⠃⠉' },
  'nato-phonetic': { input: { input: 'SOS box' }, text: 'Sierra Oscar Sierra / Bravo Oscar Xray' },
  'markdown-table-generator': {
    stats: { Rows: '2', Columns: '3' },
    text: (text) =>
      assert.deepEqual(
        text.trim().split('\n').map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim().replace(/^-+$/, '-'))),
        [['Name', 'City', 'Score'], ['-', '-', '-'], ['Ada', 'London', '8'], ['Lin', 'Oslo', '12']],
      ),
  },
  'markdown-frontmatter': {
    input: { title: 'My notes', author: 'Ada' },
    text(text) {
      const [, head, body] = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
      yaml({ title: 'My notes', author: 'Ada' })(head.replace(/^date.*\n?/m, ''));
      // Today, also when the day has just changed
      const days = [60000, 0].map((ago) => new Date(Date.now() - ago).toLocaleDateString('sv'));
      assert.ok(days.includes(head.match(/^date: (.*)$/m)?.[1]), head);
      assert.equal(body.trim(), '# Notes\n\nHello world.');
    },
  },
  'html-article-extractor': { stats: { 'Article words': '10' }, text: '# Lab notes\n\nLocalKit runs offline.\n\nFiles stay on the device.\n' },
  'html-table-extractor': {
    stats: { Tables: '1' },
    table: [['1', '2', '2']],
    files: { 'table-1.csv': (bytes) => assert.equal(bytes.toString().trim().replaceAll('\r', ''), 'Name,Score\nAda,8') },
  },
  'text-pagination': { stats: { Pages: '1', Lines: '5' }, varies: ['place'] },
  'markdown-slides': {
    stats: { Slides: '2' },
    text(text) {
      const slides = text.split(/<section\b/).slice(1);
      assert.equal(slides.length, 2);
      assert.match(slides[0], /<h1[^>]*>Title slide<\/h1>\s*<p>Welcome\.<\/p>/);
      assert.match(slides[1], /<h2[^>]*>Agenda<\/h2>\s*<ul>\s*<li>One<\/li>\s*<li>Two<\/li>\s*<\/ul>/);
    },
  },
  'markdown-to-docx': {
    stats: { Paragraphs: '6' },
    files: {
      'document.docx': async (bytes) =>
        assert.deepEqual(await paragraphs(bytes), [
          { text: 'Project notes', bold: 'Project notes', style: 'Heading1' },
          { text: 'LocalKit runs offline.', bold: 'offline', style: undefined },
          { text: '•Fast', bold: '', style: undefined },
          { text: '•Private', bold: '', style: undefined },
          { text: 'Code', bold: 'Code', style: 'Heading2' },
          { text: 'const local = true;', bold: '', style: 'Code' },
        ]),
    },
  },
  'recipe-scaler': { stats: { Scaled: '4' }, text: '1 1/2 cup sugar\n3 cups flour\n4 eggs\n1 tsp salt' },
  'list-converter': [
    { stats: { Items: '4' }, text: 'banana\napple\ncherry\napple' },
    { input: { to: 'Semicolon', sort: true, dedupe: true }, stats: { Items: '3' }, text: /^apple; ?banana; ?cherry$/ },
  ],
  'list-compare': {
    stats: { Common: '2', 'Only in first': '1', 'Only in second': '1' },
    text: 'Common to both (2):\nbread\nmilk\n\nOnly in first (1):\napples\n\nOnly in second (1):\ncheese',
  },
  'numeronym-generator': { stats: { Words: '3' }, text: 'i18n a11y k8s' },
  'string-obfuscator': { text: `${'*'.repeat(15)}1111\n${'*'.repeat(16)}.com` },
  'string-escape': [
    { text: 'caf\\u00e9\\t\\"quoted\\"' },
    { input: { mode: 'Unescape', input: 'caf\\u00e9\\t\\"quoted\\"' }, text: 'café\t"quoted"' },
  ],
  'base64-file-converter': { stats: { Bytes: '5' }, text: /^5 bytes decoded/, files: { 'hello.txt': 'hello' } },
  'phone-formatter': {
    stats: { Country: 'United Kingdom', E164: '+442079460018', Valid: 'Yes' },
    lines: ['Length check: valid length'],
    text(text) {
      assert.deepEqual(text.split('\n').map((line) => line.split(':')[0]), ['E.164', 'International', 'National', 'Country', 'Length check']);
      const line = (label) => text.match(new RegExp(`^${label}: (.*)$`, 'm'))[1].replaceAll(/[ ()-]/g, '');
      assert.deepEqual(['E.164', 'International', 'National', 'Country'].map(line), ['+442079460018', '+442079460018', '02079460018', 'UnitedKingdom']);
    },
  },
  'docker-compose-converter': {
    stats: { Service: 'web', Image: 'nginx:alpine' },
    text: yaml({
      services: {
        web: {
          image: 'nginx:alpine',
          container_name: 'web',
          ports: ['8080:80'],
          volumes: ['app-data:/data'],
          environment: ['NODE_ENV=production'],
        },
      },
      volumes: { 'app-data': { name: 'app-data' } },
    }),
  },
  'char-code-tool': [
    { stats: { Characters: '5', Base: 'Decimal' }, text: '72 101 108 108 111' },
    { input: { mode: 'Codes to Text', input: '72 101 108 108 111' }, text: 'Hello' },
  ],
  // Python: quopri.encodestring
  'quoted-printable-codec': { stats: { Bytes: '33', 'Encoded chars': '59' }, text: 'Caf=C3=A9 =E2=80=94 d=C3=A9j=C3=A0 vu! Price =3D =E2=82=AC5' },
  'word-counter': counted(['Words', 'Characters', 'Sentences', 'Reading time']),
  'text-analyzer': counted(['Words', 'Characters', 'Without spaces', 'Sentences', 'Paragraphs', 'Lines', 'Bytes', 'Reading time', 'Speaking time']),
  'reading-time': counted(['Words', 'Reading time', 'Speaking time']),
  'sentence-counter': counted(['Sentences', 'Words'])[0],
  'paragraph-counter': counted(['Paragraphs', 'Sentences', 'Words'])[0],
  'line-counter': counted(['Lines', 'Words'])[0],
  'duplicate-word-finder': { table: ['blue', 'sky', 'today', 'example.test'].map((word) => [word, '2']) },
  'lorem-ipsum': {
    text: Array(3)
      .fill(
        'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Integer bibendum justo vel magna vehicula, quis blandit nunc fermentum. ' +
          'Vivamus laoreet dui sit amet velit feugiat, vitae interdum eros malesuada. Suspendisse potenti. Mauris sollicitudin nisi sed nisl tincidunt, in placerat orci dictum.',
      )
      .join('\n\n'),
  },
  'text-to-pdf': { varies: ['place'], check: ({ files }, tools) => paperLines(files[0].bytes, ['Plain fixture text.'], tools) },
  'markdown-to-pdf': { varies: ['place'], check: ({ files }, tools) => paperLines(files[0].bytes, ['Local title', 'Subheading', 'Example and bold.'], tools) },
  'html-to-pdf': { varies: ['place'], check: ({ files }, tools) => paperLines(files[0].bytes, ['Local title', 'Test body.'], tools) },
  'docx-to-pdf': { varies: ['place'], check: ({ files }, tools) => paperLines(files[0].bytes, ['Local Word test'], tools) },
  'pptx-to-pdf': { varies: ['place'], check: ({ files }, tools) => paperLines(files[0].bytes, ['Local PowerPoint slide'], tools) },
};
