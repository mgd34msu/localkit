// Checksum lists with unusual names, ids in calendar files, sentences of long texts and the line comparison.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { diffTextLines } from '../../src/shared/diff.js';
import { createTextCounter } from '../../src/shared/text-statistics.js';
import { countCharacters, sentences, words } from '../../src/shared/words.js';
import { tools as fileTools } from '../../src/tools/files.js';
import { tools as socialTools } from '../../src/tools/social.js';

const sha = (value) => createHash('sha256').update(value).digest('hex');
const file = (name, value = name) => new File([value], name);
const manifest = (values) => fileTools['checksum-manifest'].run({ manifest: '', ...values }, {});
const verify = async (list, files) => (await manifest({ mode: 'Verify manifest', files, manifest: list })).table.rows.map((row) => row[2]);

test('checksum lists hold every file name as sha256sum writes and reads it', async () => {
  const names = ['*star', ' x', 'end ', 'a\\nb', 'line\nbreak', 'cr\rx', 'tab\tin', ' ', 'x'], files = names.map((name) => file(name));
  // What sha256sum 9.12 prints for these files
  const list = ['  *star', '   x', '  end ', '  a\\\\nb', '  line\\nbreak', '  cr\\rx', '  tab\tin', '   ', '  x'].map((rest, i) => (/^[345]$/.test(i) ? '\\' : '') + sha(names[i]) + rest + '\n').join('');
  assert.equal((await manifest({ mode: 'Generate manifest', files })).text, list);
  const tagged = list.replace(/^(\\?)(\w{64}) {2}(.*)$/gm, '$1SHA256 ($3) = $2');
  for (const lines of [list, list.replaceAll('\n', '\r\n'), list.replace(/^(\\?\w{64}) {2}/gm, '$1 *'), tagged]) {
    const { table } = await manifest({ mode: 'Verify manifest', files, manifest: lines });
    assert.deepEqual(table.rows.map((row) => [row[0], row[2]]), names.map((name) => [name, 'OK']));
    // A file that is gone is not replaced by one with a similar name.
    for (const [i, gone] of names.entries()) assert.deepEqual(await verify(lines, files.filter((_, at) => at !== i)), names.map((name) => name === gone ? 'Missing' : 'OK'), gone);
  }
  // Lists that were aligned, indented or pasted
  const hash = sha('x');
  for (const line of [`${hash} x`, `${hash}\tx`, `  ${hash}     x`, `${hash}  x  `, `${hash}  *x`, `${hash}   ./x`]) assert.deepEqual(await verify(`${line}\n${line}`, [file('x')]), ['OK', 'OK'], line);
  assert.deepEqual(await verify(`${hash}   x\n${hash}  x`, [file('x')]), ['Missing', 'OK']);
});

test('checksum lists find a name whose accents are written the other way', async () => {
  const one = 'B\u00fccher', two = 'Bu\u0308cher', line = (name, value) => `${sha(value)}  ${name}\n`;
  for (const [listed, chosen] of [[one, two], [two, one], [one, one], [two, two]]) {
    assert.deepEqual(await verify(line(listed, 'a'), [file(chosen, 'a')]), ['OK']);
    assert.deepEqual(await verify(line(listed, 'a'), [file(chosen, 'b')]), ['MISMATCH']);
    const inside = Object.defineProperty(file('a.txt', 'a'), 'webkitRelativePath', { value: `${chosen}/${chosen}/a.txt` });
    assert.deepEqual(await verify(line(`${listed}/a.txt`, 'a'), [inside]), ['OK']);
  }
  // Both names in one folder are two files.
  const both = line(one, 'a') + line(two, 'a');
  assert.deepEqual(await verify(both, [file(one, 'a'), file(two, 'a')]), ['OK', 'OK']);
  assert.deepEqual(await verify(both, [file(two, 'a')]), ['Missing', 'OK']);
  assert.deepEqual(await verify(line(one, 'a'), [file(one, 'b'), file(two, 'a')]), ['MISMATCH']);
});

const plan = (input) => socialTools['content-calendar'].run({ input }, {});
const ids = async (input) => (await (await plan(input)).files[0].blob.text()).match(/^UID:.+$/gm);
test('Content Calendar gives a post the same id in every export and other posts other ids', async () => {
  const first = '2026-01-05 | Instagram | Company A reel', second = '2026-01-05 | X | Company B thread';
  const [id] = await ids(first);
  assert.match(id, /^UID:[\da-f]{32}@localkit$/);
  assert.deepEqual(await ids(first), [id]);
  assert.notEqual((await ids(second))[0], id);
  assert.equal((await ids(`2026-01-02 | X | New\n${second}\n${first}`))[2], id);
  assert.equal(new Set(await ids(`${first}\n${first}\n${first}`)).size, 3);
  assert.deepEqual((await ids(`${first}\n${first}`))[0], id);
});
test('Content Calendar says what is wrong with a line that begins with a date', async () => {
  const reason = async (line) => (await plan(line + '\n2026-01-07 | X | Thread')).skipped[0].reason;
  for (const line of ['2026-01-05, Instagram, Post the reel', '2026-01-05\tInstagram\tPost', '2026-01-05', '2026-01-05, Instagram | Post']) assert.match(await reason(line), /^needs a platform and an idea behind the date, with "\|" between them/, line);
  assert.match(await reason('2026-01-05 10:00 | X | Post'), /^has "10:00" between the date and the first "\|"/);
  assert.match(await reason('2026-02-30, X, Post'), /^2026-02-30 is not a date/);
  for (const line of ['X | 2026-01-05 | Post', '2026-01-055 | X | Post']) assert.match(await reason(line), /^does not begin with a date/);
});

test('an unchanged last line is not shown as changed when line ends are mixed', async () => {
  const parts = async (before, after) => (await diffTextLines(before, after)).map((part) => (part.added ? '+' : part.removed ? '-' : ' ') + part.value.replaceAll('\r', ''));
  assert.deepEqual(await parts('a\nb\r\nb', 'a\nb\r\nb\nc'), [' a\nb\nb\n', '+c']);
  assert.deepEqual(await parts('a\nb\r\nb\nc', 'a\nb\r\nb'), [' a\nb\nb\n', '-c']);
  assert.deepEqual(await parts('a\nb\nb', 'a\nb\nb\r\nc'), [' a\nb\nb\n', '+c']);
  assert.deepEqual(await parts('a', 'a\n'), [' a\n']);
  assert.deepEqual(await parts('a\nb', 'c\nb\nd'), ['-a\n', '+c\n', ' b\n', '+d']);
  assert.deepEqual(await parts('x', 'y'), ['-x\n', '+y']);
});

const counted = (counter, text) => { const steps = counter(text); for (let n = 1; ; n++) { const { done, value } = steps.next(); if (done) return { ...value, n }; } };
const wrap = (text, width) => text.replace(new RegExp(`(.{1,${width}}) `, 'g'), '$1\n');
test('the sentences of a long text are the same whether it is counted in parts or as a whole', () => {
  const doctor = 'Dr. Smith met Mr. Jones on Jan. 5 at 3 p.m. in the U.S. office. ', miller = 'We saw Mrs. Miller at www.a.org/b?c=1. "It is late. We must go now," she said, and left. Really? Yes! ';
  const samples = [doctor.repeat(300), 'Yes ' + doctor.repeat(300), miller.repeat(200), wrap(miller.repeat(200), 72), wrap('Yes we did. ' + miller.repeat(200), 72), wrap('words without any full stop go on here '.repeat(500), 72),
    'ภาษาไทยเป็นภาษาที่มีระดับเสียง'.repeat(500), '今天天气很好。我们去公园。'.repeat(1200), `${wrap(doctor.repeat(300), 60)}\n\n${wrap(miller.repeat(200), 72)}\n\nEnd`];
  const counter = createTextCounter();
  for (const text of samples) {
    const all = counted(counter, text), name = text.slice(0, 30);
    assert.deepEqual([all.sentences, all.words, all.characters], [sentences(text).length, words(text).length, countCharacters(text)], name);
  }
  // Runs that are longer than a part.
  for (const [run, before, after] of [[' ', 'x', 'x End here.'], ['. ', 'One two', 'x End here.'], ['。', 'One two. ', 'End here.'], ['=', 'a '.repeat(3000) + 'End. ', ' he said. Then'], ['» ', 'One two. ', 'x End here.'], ['"', 'He left. ', ' "Go," she said. End']]) {
    const text = before + run.repeat(14000 / run.length) + after;
    assert.equal(counted(counter, text).sentences, sentences(text).length, run);
  }
  // An edit has only the parts around it counted again.
  const long = miller.repeat(1200);
  counted(counter, long);
  const edited = long.slice(0, 60000) + 'One more. ' + long.slice(60000);
  const { sentences: found, n } = counted(counter, edited);
  assert.equal(found, sentences(edited).length);
  assert.ok(n < 15, `${n} steps`);
});
