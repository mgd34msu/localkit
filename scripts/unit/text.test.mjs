import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { findHexColors } from '../../src/shared/hex-colors.js';
import { tools } from '../../src/tools/text.js';
import { assertEven, processorTime } from './processor-time.mjs';

const run = async (id, values) => tools[id].run({ ...Object.fromEntries(tools[id].fields.map((field) => [field.id, field.value])), ...(typeof values === 'string' ? { input: values } : values) });
const program = (name, args, input) => execFileSync(name, args, { input, env: { ...process.env, LC_ALL: 'C.UTF-8' } }).toString();

test('every tool that looks for something says when there is none of it', async () => {
  const names = {
    'extract-urls': 'links', 'extract-emails': 'email addresses', 'extract-hashtags': 'hashtags', 'extract-mentions': 'mentions', 'extract-numbers': 'numbers', 'extract-phone-numbers': 'phone numbers',
    'markdown-link-extractor': 'links', 'extract-dates': 'dates', 'extract-ips': 'addresses', 'extract-mac-addresses': 'MAC addresses', 'extract-uuids': 'UUIDs', 'extract-hex-colors': 'colors',
  };
  for (const [id, name] of Object.entries(names)) {
    // The sentence is a note. As text it would go on to the next step of a recipe.
    const { text, note, stats, table } = await run(id, 'nothing here');
    assert.deepEqual([text, note], ['', `No ${name} were found.`], id);
    assert.deepEqual(Object.values(stats), [0], id);
    assert.equal(table, undefined, id);
  }
  assert.equal(await run('extract-emails', 'write to ada@example.org'), 'ada@example.org');
});

const countingTools = ['word-counter', 'text-analyzer', 'reading-time', 'line-counter', 'sentence-counter', 'paragraph-counter', 'readability-scorer', 'character-metrics'];
const hyphenated = {
  'The state-of-the-art well-known mother-in-law came.': 5,
  'A 24-hour e-mail, on 2024-03-07 at U.S.-based firms.': 8,
  'pre- and post-war': 3,
  'non\u2011breaking and real\u2010hyphens': 3,
  "It's a rock-'n'-roll café-bar.": 4,
  'A rock-’n’-roll and rock-‘n’-roll band.': 5,
  "One jack-o'-lantern in the runnin'-around '80s-'90s.": 6,
  "The dogs' - and the cats'- homes": 6,
};
test('a word with hyphens is one word, as wc counts it', async () => {
  for (const [text, count] of Object.entries(hyphenated)) {
    // For wc a dash with a space on both sides is a word as well.
    assert.equal(Number(program('wc', ['-w'], text.replaceAll(' - ', ' '))), count, text);
    for (const id of countingTools) assert.equal((await run(id, text)).stats.Words, count, `${id}: ${text}`);
  }
  // A dash keeps words apart, and so does a hyphen between two others, at the edge of a word or in Chinese.
  for (const text of ['one\u2014two', 'one\u2013two', 'one--two', 'one - two', 'one- two', 'one -two', 'one-\ntwo', "one' two", "one'- two", "one -'two", "one--'two"]) assert.equal((await run('word-counter', text)).stats.Words, 2, text);
  assert.equal((await run('word-counter', '中-文')).stats.Words, 2);
  assert.deepEqual((await run('duplicate-word-finder', 'Well-known and well-known')).table.rows, [['well-known', 2]]);
});

test('words with hyphens are also one word where Intl.Segmenter is missing', () => {
  const script = `delete Intl.Segmenter; const { words } = await import(${JSON.stringify(new URL('../../src/shared/words.js', import.meta.url).href)});
    console.log(JSON.stringify(['The state-of-the-art e-mail of 2024-03-07.', 'one--two one- two', '中-文', "A rock-'n'-roll jack-o'-lantern."].map(words)));`;
  assert.deepEqual(JSON.parse(program(process.execPath, ['--input-type=module', '-e', script])), [['The', 'state-of-the-art', 'e-mail', 'of', '2024-03-07'], ['one', 'two', 'one', 'two'], ['中', '文'], ['A', "rock-'n'-roll", "jack-o'-lantern"]]);
});

test('the parts of a word with hyphens give its syllables, and short parts do not make it a hard word', async () => {
  const easy = (await run('readability-scorer', 'The state-of-the-art mother-in-law came.')).stats;
  assert.equal(easy.Syllables, 10);
  assert.equal(easy['Gunning fog'], 1.6);
  assert.equal((await run('readability-scorer', 'A family-friendly cat sat.')).stats['Gunning fog'], 11.6);
});

test('a long run of words with hyphens is counted in one pass', async () => {
  for (const unit of ['ab-', "ab-'"]) await assertEven((length) => unit.repeat(length / unit.length), async (text) => { await run('word-counter', text); await run('readability-scorer', text); }, 12e4, unit);
});

test('the line break at the end of a text is not one more line', async () => {
  const text = 'b\na\n\nc\na\n';
  assert.equal(await run('sort-lines', text), program('sort', [], text));
  assert.equal(await run('sort-lines', { input: text, reverse: true }), program('sort', ['-r'], text));
  assert.equal(await run('sort-lines', { input: '10\n9\n', sort: 'Numeric' }), program('sort', ['-n'], '10\n9\n'));
  assert.equal(await run('reverse-lines', text), program('tac', [], text));
  assert.equal(await run('line-numbers', text), program('cat', ['-n'], text).replace(/^ *(\d+)\t/gm, '$1  '));
  assert.equal(await run('remove-duplicate-lines', text), program('awk', ['!seen[$0]++'], text));
  assert.equal(await run('text-cleaner', { input: text, blank: false, sort: true }), program('sort', [], text));
  assert.equal(await run('text-cleaner', { input: text }), 'b\na\nc\na');
  for (let i = 0; i < 20; i++) {
    const shuffled = await run('shuffle-lines', text);
    assert.ok(shuffled.endsWith('\n'));
    assert.equal(program('sort', [], shuffled), program('sort', [], text));
  }
  for (const input of [text, 'one two three\nfour\n', 'one\r\ntwo\r\n', '\n', '']) for (const id of ['line-counter', 'text-analyzer', 'character-metrics']) assert.equal((await run(id, input)).stats.Lines, Number(program('wc', ['-l'], input)), `${id}: ${JSON.stringify(input)}`);
  // Without it nothing changes, and no line break is added.
  assert.equal(await run('reverse-lines', 'a\nb'), 'b\na');
  assert.equal((await run('line-counter', 'a\nb')).stats.Lines, 2);
});

test('hex colors are not mistaken for numbered characters and web addresses', async () => {
  assert.equal((await run('extract-hex-colors', '<p>Don&#8217;t &#169; 2026 &#1234; &amp;#8217;</p> see page.html#add')).note, 'No colors were found.');
  const cases = {
    'https://a.org/#add www.a.org/#add a.org/x/#fade /docs/#add docs/a.html#add "/#add" https://a.org/x#abc': '',
    '<a href="#add">x</a> <use xlink:href=\'#fade\'/> <a href=#add> url(#add) url( "#fade" ) {"href":"#add"}': '',
    'issue#123 été#fff _#fff $x#fff ##fff': '',
    '#fffé #ff #12345 #fffff #fffffff #ggg': '',
    // Minified CSS
    'a{color:#fff;border:1px solid#ccc;box-shadow:0 0 5px#000,0 0 0#111,0 0 .5em#222,0 -2px#333}': '#fff #ccc #000 #111 #222 #333',
    'a{background:url(https://a.org/b.png)#abc;background:url(x.png) center/cover#def}': '#abc #def',
    '<font color=#ff0000 bgcolor="#00ff00">': '#ff0000 #00ff00',
    '#fff/#000 Black/#000000 #aaa-#bbb (#ccc) [#ddd] #eee, Farbe:#D3F578.': '#fff #000 #000000 #aaa #bbb #ccc #ddd #eee #D3F578',
    '颜色#fff和#000': '#fff #000',
    '#abcd #abcdef01': '#abcd #abcdef01',
  };
  for (const [text, colors] of Object.entries(cases)) assert.equal(findHexColors(text).map(({ index, text: color }) => { assert.equal(text.slice(index, index + color.length), color); return color; }).join(' '), colors, text);
  for (const unit of ['#fff', '#fff ', 'https://a.org/#fff', 'a(#fff', '#', '5px#000 ']) await assertEven((length) => unit.repeat(length / unit.length), findHexColors, 25e4, unit);
});

test('a value in capital and in small letters is counted once', async () => {
  const cases = {
    'extract-uuids': ['123E4567-E89B-12D3-A456-426614174000', '123e4567-e89b-12d3-a456-426614174000'],
    'extract-hex-colors': ['#fff', '#FFF'], 'extract-mac-addresses': ['00:1A:2B:3C:4D:5E', '00:1a:2b:3c:4d:5e'], 'extract-ips': ['2001:DB8::1', '2001:db8::1'],
  };
  for (const [id, [first, second]] of Object.entries(cases)) {
    const { text, stats, table } = await run(id, `A ${first} a ${second}, ${first}`);
    assert.deepEqual([text, Object.values(stats), table.rows], [first, [1], [[first, 3]]], id);
  }
  assert.equal((await run('extract-ips', 'fe80::A%Eth0 fe80::a%eth0')).table.rows.length, 2);
});

test('a CSV with semicolons becomes a table with the right columns', async () => {
  const table = async (input, delimiter = 'Auto') => (await run('markdown-table-generator', { input, delimiter })).text;
  const semicolons = 'Stadt;Umsatz\nKöln;1.200,50\nBonn;900,00';
  const wanted = '| Stadt | Umsatz   |\n| ----- | -------- |\n| Köln  | 1.200,50 |\n| Bonn  | 900,00   |\n';
  for (const [input, delimiter] of [[semicolons], [semicolons, 'Semicolon'], ['sep=;\n' + semicolons], ['\ufeff' + semicolons.replaceAll('\n', '\r\n') + '\r\n'], [semicolons.replaceAll(';', '\t')], [semicolons.replaceAll(';', '|')], [semicolons.replaceAll(';', '|'), 'Pipe'], ['Stadt,Umsatz\nKöln,"1.200,50"\nBonn,"900,00"']]) {
    assert.equal(await table(input, delimiter), wanted, input);
  }
  assert.equal(await table('a;b,c\n1;2,3', 'Comma'), '| a;b | c   |\n| --- | --- |\n| 1;2 | 3   |\n');
  assert.equal(await table('Name,Note\nAda,a; b\nLin,c; d'), '| Name | Note |\n| ---- | ---- |\n| Ada  | a; b |\n| Lin  | c; d |\n');
});

test('times and sizes in a recipe stay as they are and are named', async () => {
  const fixed = ['10 min rest', '30 minutes at 180 °C', '9 inch pan', '2 hours in the fridge', '10-12 minutes', '1 to 2 hours', '1 1/2 hours', '½ hour', '10 min. Ruhezeit', '2 Std. kühlen', '1 Stunde', '45 Minuten', '2 heures', '1h30 de repos', '2 horas', '2 ore', '3 days',
    '- 20 x 30 cm dish', '20cm x 30cm tin', '23cm springform', '9x13 inch pan', '9" pan', '9 in. pan', '9 in round tin', '1 hour to 2 hours', '30 секунд', '30 минут', '30分钟', '2時間', '10분',
    '9 " pan', '9" x 13" pan', '9"x13" pan', "9''x13'' pan", '20 x 30 cm', '20 x 30 cm (8 x 12 inch) baking dish', '20 x 30 x 5 cm tin', '9 x 13-inch nonstick pan', '9 x 5-inch loaf pans', '25 x 11 cm loaf tins', '200 x 300 mm tray', '20 x 30 cm Backform', '20x30厘米',
    '9 x 13 pan', '9x13 pan', '9 in x 13 in pan', '9 by 13 pan', '9-by-13-inch pan', '9 in (23 cm) pan', '9 in cast-iron skillet', '2 x 10 minute rests',
    '2 months in the freezer', '3 Monate', '2 mois', '3个月', '1 year', '1 and a half hours', '1 and a half to 2 hours', '350 F oven', '350 degrees F', '350F', '350°F oven', '180 °C', '180 C fan', '180C/160C fan', '350-375 F', '180 to 200 C', '180 Grad', '180度'];
  const result = await run('recipe-scaler', { recipe: [...fixed, '2 eggs'].join('\n'), factor: 2 });
  assert.equal(result.text, [...fixed, '4 eggs'].join('\n'));
  assert.deepEqual(result.stats, { Scaled: 1, 'Not scaled': fixed.length });
  assert.match(result.note, /^Not scaled, because a time, a temperature or a size stays the same: “10 min rest”, “30 minutes at 180 °C”, “9 inch pan” and \d+ more\.$/);
  const scaled = { '2 minute steaks': '4 minute steaks', '1 day-old loaf': '2 day-old loaf', '20 dag mąki': '40 dag mąki', '2 in Scheiben geschnittene Äpfel': '4 in Scheiben geschnittene Äpfel', '2 x 400 g cans': '4 x 400 g cans', '2 10-inch tortillas': '4 10-inch tortillas', '1 or 2 onions': '2 or 4 onions', '2 minced cloves': '4 minced cloves', '2 hot dogs': '4 hot dogs', '1 (5 cm) stick': '2 (5 cm) stick', '3 cm3': '6 cm3', '1 horseradish': '2 horseradish',
    '2 "large" eggs': '4 "large" eggs', '3 "Knorr" cubes': '6 "Knorr" cubes', '1 "heaping" tbsp flour': '2 "heaping" tbsp flour', '30 to 40 "large" prawns': '60 to 80 "large" prawns', "1 ''big'' onion": "2 ''big'' onion", '2 "00" flour bags': '4 "00" flour bags', '2 10" tortillas': '4 10" tortillas',
    '2 x 10-inch tortillas': '4 x 10-inch tortillas', '4 x 25 cm tortillas': '8 x 25 cm tortillas', '6 x 15cm wooden skewers': '12 x 15cm wooden skewers', '2 x 20 cm round cake tins': '4 x 20 cm round cake tins', '2 x 10" tortillas': '4 x 10" tortillas', '2 x 9-inch pans': '4 x 9-inch pans', '12 x 8cm tartlet tins': '24 x 8cm tartlet tins',
    '12 x 400 g tins tomatoes': '24 x 400 g tins tomatoes', '2x400g cans': '4x400g cans', '2x20cm tins': '4x20cm tins', '2 x 20 x 30 cm tins': '4 x 20 x 30 cm tins',
    '1 and a half cups milk': '3 cups milk', '2 and a quarter cups': '4 1/2 cups', '2 c flour': '4 c flour', '3 figs': '6 figs', '2 grated carrots': '4 grated carrots' };
  assert.equal((await run('recipe-scaler', { recipe: Object.keys(scaled).join('\n'), factor: 2 })).text, Object.values(scaled).join('\n'));
  const both = await run('recipe-scaler', { recipe: '10 min rest\nBake at 180 °C\n2 eggs', factor: 2 });
  assert.match(both.note, /: “10 min rest”\. Not scaled, because no amount at the start of the line was recognised: “Bake at 180 °C”\.$/);
  assert.match((await run('recipe-scaler', { recipe: '1 and a half-pound chicken', factor: 2 })).note, /no amount at the start of the line was recognised/);
  assert.equal((await run('recipe-scaler', { recipe: '2 x 20 x 30 cm tins', factor: 2 })).note, undefined);
  const start = processorTime();
  for (const line of ['1 x '.repeat(3e4), '9 x 13 ' + 'pan '.repeat(3e4), '9 ' + '"a '.repeat(3e4), '1 and a '.repeat(2e4), '9 in' + ' a'.repeat(3e4), '9 x 13 ' + '('.repeat(3e4), '1-'.repeat(5e4), '1'.repeat(3e4)]) await run('recipe-scaler', { recipe: line, factor: 2 });
  assert.ok(processorTime() - start < 1000);
});

test('two sides of paper, dough and dishes stay, and pieces for a pan are scaled', async () => {
  const fixed = ['30 x 40 cm sheet of baking paper', '9 x 13-inch glass baker', '9 x 13 in baker, greased', '20 x 30 cm rectangle of puff pastry', '12 x 18 inch sheet of foil', '12 x 18 in sheet of foil', '9 x 13 inch Pyrex', '30 x 40 cm parchment', '30 x 40 cm Backpapier', '30 x 40 cm sheets of foil', '10 x 30 cm strip of pastry', '12 x 12 cm squares of baking paper',
    '13 x 18 inch sheet pans', '9 x 9 inch square pans', '20 x 30 cm tin for the cake', '9 x 13 inch to line the pan', '20 x 30 cm greased and lined tin', '20 x 30 cm mit Backpapier ausgelegte Form', '30 x 40 cm sheet of baking paper for the pan'];
  const result = await run('recipe-scaler', { recipe: fixed.join('\n'), factor: 2 });
  assert.equal(result.text, fixed.join('\n'));
  assert.deepEqual(result.stats, { Scaled: 0, 'Not scaled': fixed.length });
  const scaled = { '10 x 25 cm tortillas for the pan': '20 x 25 cm tortillas for the pan', '10 x 12 cm ramekins': '20 x 12 cm ramekins', '10 x 25 cm tortillas in a dish': '20 x 25 cm tortillas in a dish', '12 x 15 cm pita breads and a dish': '24 x 15 cm pita breads and a dish', '10 x 25 cm Fladen für die Form': '20 x 25 cm Fladen für die Form',
    '24 x 8 cm balls of dough': '48 x 8 cm balls of dough', '24 x 10 cm squares of pastry': '48 x 10 cm squares of pastry', '24 x 5 cm paper cases': '48 x 5 cm paper cases', '24 x 5 cm sausages in pastry': '48 x 5 cm sausages in pastry', '1 x 5 cm piece of ginger': '2 x 5 cm piece of ginger', '4 x 30 cm sheets of filo': '8 x 30 cm sheets of filo' };
  assert.deepEqual((await run('recipe-scaler', { recipe: Object.keys(scaled).join('\n'), factor: 2 })).text.split('\n'), Object.values(scaled));
  const start = processorTime();
  for (const words of ['sheets of ', 'for ', 'folie', 'foils ', 'paper', ' ', 'in ']) await run('recipe-scaler', { recipe: '30 x 40 cm ' + words.repeat(2e4) + 'x', factor: 2 });
  assert.ok(processorTime() - start < 1000);
});

test('a mail address with written signs is listed once, as it is read', async () => {
  assert.equal(await run('extract-emails', '{"a":"j\\u00fcrgen@x.com"} jürgen@x.com ada@x.com'), 'jürgen@x.com\nada@x.com');
});

test('links are read from the text below the settings that Markdown Preview leaves out', async () => {
  assert.equal(await run('markdown-link-extractor', '---\nNote: we meet on Friday,\nsee [agenda](https://a.example/).\nBring a pen.\n---\n[b](c)'), 'agenda\thttps://a.example/\nb\tc');
  for (const settings of ['{"url":"https://no.com"}', 'url: https://no.com', '? a\n: b https://no.com']) assert.equal(await run('markdown-link-extractor', `---\n${settings}\n---\n[a](b)`), 'a\tb');
  assert.equal(await run('markdown-link-extractor', '\uFEFF---\n---\n[a](b)'), 'a\tb');
  // Settings with a mistake are left out as well, and the note names the line.
  const broken = '---\nurl: https://no.com\ntitle: a: b\n---\n';
  const some = await run('markdown-link-extractor', broken + '[a](b)'), none = await run('markdown-link-extractor', broken + 'nothing');
  assert.equal(some.text, 'a\tb');
  assert.match(some.note, /^The settings at the start of the text have a mistake on line 3\./);
  assert.deepEqual([none.text, none.stats], ['', { 'Links found': 0 }]);
  assert.match(none.note, /have a mistake on line 3\..* No links were found\.$/);
});

test('new settings begin in the column of those that are there', async () => {
  const set = async (block, end = '---') => (await run('markdown-frontmatter', { input: `---\n${block}\n${end}\nbody`, mode: 'Set frontmatter', title: 'B', author: 'Ann', tags: 'p, q' })).replace(/date: \d{4}-\d\d-\d\d(?=\n)/, 'date: TODAY');
  assert.equal(await set('  title: A\n  draft: true'), '---\n  title: B\n  draft: true\n  author: Ann\n  tags:\n    - p\n    - q\n  date: TODAY\n---\nbody');
  assert.equal(await set('# mine\n    ? title\n    : A\n    tags: [x] # short\n    # n\n    n: 0x1F', '...'), '---\n# mine\n    title: B\n    # short\n    tags:\n      - p\n      - q\n    # n\n    n: 0x1F\n    author: Ann\n    date: TODAY\n---\nbody');
  // The settings can be read again, all of them.
  const { splitFrontmatter } = await import('../../src/shared/frontmatter.js');
  const [data, body] = await splitFrontmatter(await set('  title: A\n  # c\n\n  tags:\n    - x\n  z: 1'));
  assert.deepEqual([Object.keys(data), data.title, data.tags, body], [['title', 'tags', 'z', 'author', 'date'], 'B', ['p', 'q'], 'body']);
});

test('a line of # signs in settings with a mistake is read at once', async () => {
  // The time doubled with every sign: 26 of them took about ten seconds.
  const start = processorTime(), { text, note } = await run('markdown-frontmatter', { input: `---\ntitle: a: b\n${'#'.repeat(26)}\n- one\n${'#'.repeat(26)}\n# two\nlayout: post\n---\nbody`, mode: 'Set frontmatter', title: 'B', author: '', tags: '' });
  assert.ok(processorTime() - start < 2000);
  assert.match(text, /^---\ntitle: B\n#{26}\n# two\nlayout: post\n/);
  assert.match(note, /#{26}/);
});

test('NATO code words are read with signs between them, and digits as they are spoken', async () => {
  const read = (input) => run('nato-phonetic', { mode: 'NATO to text', input });
  const cases = {
    'Alpha-Bravo-Charlie': 'abc', 'Alpha, Bravo, Charlie': 'abc', 'Alpha One Seven Niner': 'a179', 'Alpha/Bravo; Charlie.': 'abc', '"Alpha" (Bravo)': 'ab', 'ALPHA\u2013BRAVO': 'ab', 'Alpha、Bravo，Charlie': 'abc',
    'X-ray X-Ray-Yankee, x-ray, X ray': 'xxyxx', 'Zero Wun Too Tree Fower Fife Six Seven Ait Nine': '0123456789', 'Kilo-1-2-Lima': 'k12l', 'Alpha - Bravo': 'a-b', 'Hotel India / Mike Echo\nBravo': 'hi me\nb', '3.5 , a': '3.5,a', 'Alpha, 1, 7, Bravo': 'a17b',
  };
  for (const [input, text] of Object.entries(cases)) assert.equal(await read(input), text, input);
  assert.deepEqual(await read('Alpha Foo, hello-Bravo'), { text: 'afoohellob', note: 'Left as written, because they are not code words: foo, hello.' });
  assert.match((await read('aa bb cc dd ee ff gg')).note, /: aa, bb, cc, dd, ee and 2 more\.$/);
  const spell = (input) => run('nato-phonetic', { mode: 'Text to NATO', input });
  for (const text of ['call one-two at 9:30, ok?', '1.5 - 2', '"a" (b)']) assert.equal(await read(await spell(text)), text);
});
