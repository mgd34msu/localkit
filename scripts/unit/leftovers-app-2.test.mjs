// Pictures drawn very small, what counts as a text file and which tool opens it, long pasted texts, and what a profile
// import says it would replace.
import './asset-urls.mjs';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { processorTime } from './processor-time.mjs';

const source = new URL('../../src/', import.meta.url);
const shared = (name) => import(new URL(`shared/${name}.js`, source));
const timed = (run) => { const start = processorTime(), value = run(); return [value, processorTime() - start]; };

// ---- Pictures ----
// A canvas of a browser that skips pixels, as Firefox and Safari do: the first drawing on 1 × 1 pixel gives 255.
let made = [];
const context = (canvas) => ({ canvas, fillRect() {}, drawImage(...area) { canvas.drawn = area; }, getTransform: () => ({ a: 1, b: 0, c: 0, d: 1 }), getImageData: () => ({ data: [255, 255, 255, 255] }) });
globalThis.document = { createElement() {
  if (made.length > 60) throw new Error('It never stops halving.');
  const canvas = { width: 0, height: 0 }, ctx = context(canvas);
  canvas.getContext = () => ctx;
  made.push(canvas);
  return canvas;
} };

test('a picture is halved only as long as a side has more than one pixel', async () => {
  const { drawSmooth } = await shared('canvas'), ctx = context({ width: 1080, height: 1080 });
  const draw = (wide, high, across, down) => { made = []; drawSmooth(ctx, { width: wide, height: high }, 5, 7, across, down); return ctx.canvas.drawn; };
  // Lines and very long pictures, drawn in every small size.
  for (const [wide, high] of [[4000, 3], [3, 4000], [3000, 1], [1, 3000], [100000, 1], [1, 1], [2, 2]]) for (const across of [0, 0.1, 0.5, 1, 1.5, 512]) for (const down of [0, 0.1, 0.5, 1, 512]) {
    const [picture, ...area] = draw(wide, high, across, down);
    assert.deepEqual(area.slice(-4), [5, 7, across, down], `${wide} × ${high} as ${across} × ${down}`);
    if (!across || !down) assert.equal(picture.width, wide, 'nothing to draw, nothing to halve');
  }
  // What is drawn in the end has less than twice the pixels of each side, or a single one.
  const random = (most) => Math.max(1, Math.round(most ** Math.random()));
  const [, time] = timed(() => { for (let at = 0; at < 500; at++) {
    const wide = random(30000), high = random(30000), across = Math.random() < 0.2 ? Math.random() : random(2000) * Math.random(), down = Math.random() < 0.2 ? Math.random() : random(2000) * Math.random();
    const [, , , usedWide, usedHigh] = [...draw(wide, high, across, down).slice(0, 1), ...(ctx.canvas.drawn.length === 9 ? ctx.canvas.drawn.slice(1, 5) : [0, 0, wide, high])];
    assert.ok((usedWide < across * 2 || usedWide === 1) && (usedHigh < down * 2 || usedHigh === 1), `${wide} × ${high} as ${across} × ${down}: from ${usedWide} × ${usedHigh}`);
    // The memory of all the steps is given back.
    assert.ok(made.every((canvas) => canvas.width <= 1 || canvas.width === 16 && canvas.height === 16));
  } });
  assert.ok(time < 1000, `${time} ms`);
});

// ---- Files ----
const file = (name, content, type = '') => new File([content], name, { type });
const packets = (step, start) => { const bytes = new Uint8Array(step * 12).fill(0xff); for (let at = start; at < bytes.length; at += step) bytes.set([0x47, 0x40, 0, 0x10, 0, 0], at); return bytes; };
const film = packets(188, 0), camera = packets(192, 4), older = Uint8Array.from([0, 0, 1, 0xba, 0x44, 0, 4, 0, 4, 1, 0, 0]);
const song = Buffer.concat([Buffer.from('my song'.padEnd(20, '\0')), Buffer.concat(Array.from({ length: 31 }, (_, at) => Buffer.from(('bass ' + at).padEnd(22, '\0') + '\0\x08\0@\0\0\0\x01', 'latin1')))]);

test('the content of a file decides whether it is a text, not the type that belongs to its name', async () => {
  const { fileText, handover } = await shared('results'), text = 'module example.com/app\n\ngo 1.22\n';
  const types = { 'app.ts': ['', 'video/mp2t', 'video/vnd.dlna.mpeg-tts', 'text/vnd.trolltech.linguist'], 'app.mts': ['video/mp2t'], 'go.mod': ['audio/x-mod'], 'list.m3u': ['audio/x-mpegurl'], 'main.rs': ['application/rls-services+xml'], 'a.pl': ['application/x-perl'], 'id.key': ['application/vnd.apple.keynote', 'application/pgp-keys'], 'a.tex': ['application/x-tex'], 'a.png': ['image/png'] };
  for (const [name, list] of Object.entries(types)) for (const type of list) {
    assert.equal(await fileText(file(name, text, type)), text, `${name} as ${type}`);
    assert.equal((await handover({ files: [{ name, blob: new Blob([text], { type }) }] })).text, text, `${name} as ${type}`);
  }
  for (const [name, content] of [['film.ts', film], ['camera.mts', camera], ['camera.mod', older], ['song.mod', song], ['slides.key', Uint8Array.from([0x50, 0x4b, 3, 4, 20, 0, 0, 0, 8, 0])], ['a.txt', '%PDF-1.4\n1 0 obj\n']]) {
    for (const type of ['', 'text/plain', 'text/vnd.trolltech.linguist']) assert.equal(await fileText(file(name, content, type)), null, `${name} as ${type}`);
  }
});
test('text with control characters, in UTF-16 without a mark or cut off in a letter is text', async () => {
  const { fileText } = await shared('results'), { contentTypes } = await shared('file-routing');
  const wide = (text) => Buffer.from(text, 'utf16le');
  for (const [content, text] of [
    ['8=FIX.4.2\x019=65\x0135=A\x0149=SENDER\x01', undefined], ['PATH=/usr/bin\0HOME=/root\0LANG=en_US.UTF-8\0', undefined], ['fLaC is a sound format.', undefined], ['', undefined],
    [wide('Name;Ort\r\nAnna;Kiel\r\n'), 'Name;Ort\r\nAnna;Kiel\r\n'],
    // A log in Windows-1252 whose end was lost.
    [Buffer.concat([Buffer.from('Größe ok\n'.repeat(300), 'latin1'), Buffer.alloc(500)]), 'Größe ok\n'.repeat(300) + '\0'.repeat(500)],
  ]) assert.equal(await fileText(file('a.dat', content)), text ?? content);
  // The first letter that is not a basic one is cut off after its second byte.
  assert.deepEqual(contentTypes(new TextEncoder().encode('a'.repeat(2046) + 'ぁ').subarray(0, 2048)), ['txt']);
  for (const few of [[0, 1, 2, 255, 254, 0], [200, 1, 2, 3], [48, 3, 2, 1, 0, 9]]) assert.equal(await fileText(file('a.bin', Uint8Array.from(few))), null, few.join());
  assert.equal(await fileText(file('a.txt', wide('hi'))), 'hi');
  const packed = Uint8Array.from({ length: 2000 }, (_, at) => (at * 7919 + (at >> 3) * 31) & 255);
  assert.equal(await fileText(file('a.txt', packed)), null);
});

const { fileRouter, contentTypes, fieldFit, typeOf } = await shared('file-routing');
const definitions = {};
for (const name of readdirSync(new URL('tools/', source)).filter((name) => name.endsWith('.js') && name !== 'schema.js' && !name.endsWith('-worker.js'))) Object.assign(definitions, (await import(new URL(`tools/${name}`, source))).tools || {});
const catalog = ['reference-catalog.json', 'catalog-additions.json'].flatMap((name) => JSON.parse(readFileSync(new URL(name, source), 'utf8'))).filter(([id]) => definitions[id]).map(([id, name, group]) => ({ id, name, group, ...definitions[id] }));
const router = fileRouter(catalog, new Function(`return ${readFileSync(new URL('catalog.js', source), 'utf8').match(/export const aliases = (\{[\s\S]*?\n\});/)[1]}`)());
const bytesOf = (content) => new Uint8Array(Buffer.from(content));
const ranked = (name, type, content, options) => router.candidates([{ name, type, size: 5000 }], { typesOf: () => contentTypes(bytesOf(content)), ...options });

test('a text with the type of a film opens in a text tool, and a film with the name of a text in a film tool', () => {
  const text = 'export const answer: number = 42;\n', kinds = Object.fromEntries(catalog.map(({ id, fields }) => [id, (fields || []).filter((field) => field.type === 'files').map((field) => field.accept).join()]));
  for (const type of ['', 'video/mp2t', 'video/vnd.dlna.mpeg-tts', 'text/vnd.trolltech.linguist']) {
    const [first, ...others] = ranked('app.ts', type, text);
    assert.equal(first, 'eol-fixer', type);
    for (const id of others) assert.ok(!/^(?:video|audio)\/\*/.test(kinds[id]), `${id} for a text as ${type}`);
  }
  for (const [name, type] of [['go.mod', 'audio/x-mod'], ['list.m3u', 'audio/x-mpegurl']]) assert.equal(ranked(name, type, text)[0], 'text-analyzer', name);
  for (const [name, type, content] of [['film.ts', '', film], ['film.ts', 'video/mp2t', film], ['film.ts', 'text/vnd.trolltech.linguist', film], ['camera.mts', '', camera], ['camera.mod', 'audio/x-mod', older], ['clip.mp4', '', '\0\0\0\x18ftypisom\0\0\0\0']]) {
    const ids = ranked(name, type, content);
    assert.equal(ids[0], 'video-inspector', `${name} as ${type}`);
    assert.ok(ids.includes('extract-audio') && !ids.includes('eol-fixer'), `${name} as ${type}`);
  }
  assert.equal(ranked('slides.key', '', [0x50, 0x4b, 3, 4, 20, 0, 0, 0])[0], 'zip-tool');
  assert.equal(ranked('id.key', 'application/vnd.apple.keynote', '-----BEGIN PRIVATE KEY-----\n')[0], 'pem-bundle-splitter');
  // What the user has set for an ending counts for both.
  for (const content of [text, film]) assert.equal(ranked('a.ts', 'video/mp2t', content, { rules: [{ ext: 'ts', tool: 'file-hash' }] })[0], 'file-hash');
});
test('the type of a file follows its content where the ending has two meanings', () => {
  const type = (name, given, content) => typeOf({ name, type: given }, contentTypes(bytesOf(content))), films = { type: 'files', accept: 'video/*' };
  assert.equal(type('app.ts', 'video/mp2t', 'let a = 1;'), '');
  assert.equal(type('film.ts', 'text/vnd.trolltech.linguist', film), 'video/mp2t');
  assert.equal(type('a.svg', 'image/svg+xml', `<!--${'x'.repeat(3000)}--><svg/>`), 'image/svg+xml');
  assert.equal(type('a.csv', 'text/csv', 'a,b'), 'text/csv');
  assert.equal(type('a.ogv', 'video/ogg', 'OggS\0\x02\0\0'), 'video/ogg');
  assert.equal(fieldFit(films, { name: 'app.ts', type: 'video/mp2t' }, ['txt']), 0);
  assert.ok(fieldFit(films, { name: 'film.ts', type: '' }, ['m2ts']) > 0);
});

// ---- Pasted text ----
test('a long text is recognised without an error, whatever marks it holds', async () => {
  const { textKind } = await shared('text-kind'), kind = (text) => textKind(text)?.label;
  const lines = 'plain words here\n'.repeat(560000);
  for (const text of ['The 5" pipe\n' + lines, lines + 'The 5" pipe', 'The "5" pipe\n' + lines]) assert.equal(kind(text), 'Plain text');
  assert.equal(kind('name,size\n' + 'pipe,"5"" wide, new"\n'.repeat(400000)), 'Looks like CSV');
  assert.equal(kind('size,5"\nwidth,3"'), 'Plain text'); // The two marks hold a line break between them.
  assert.equal(kind('size,5"\nwidth,3'), 'Looks like CSV');
  assert.equal(kind('A="x y"\r\n\r\n# note\r\nexport B=2'), 'Looks like key=value lines');
  assert.equal(kind('anna@example.org'), 'Looks like an email address');
});
test('the time for a long text grows with its length, not with the square of it', async () => {
  const { textKind } = await shared('text-kind');
  const dots = (length) => 'a@' + 'b.'.repeat(length / 2) + ' c', time = (text) => timed(() => { for (let run = 0; run < 5; run++) textKind(text); })[1];
  time(dots(1000));
  // 20,000 dots took a second, eight times as many a minute.
  assert.ok(time(dots(320000)) < 2000);
  const table = (length) => 'one,two\n'.repeat(length / 8), short = time(table(1000000)), long = time(table(8000000));
  assert.ok(long < Math.max(short, 20) * 24, `${short} ms, ${long} ms`);
});

// ---- Profile import ----
const plain = {};
globalThis.localStorage = Object.defineProperties(plain, {
  getItem: { value: (key) => (Object.hasOwn(plain, key) ? plain[key] : null) }, setItem: { value: (key, text) => { plain[key] = String(text); } }, removeItem: { value: (key) => { delete plain[key]; } },
});
globalThis.sessionStorage = globalThis.localStorage;
globalThis.BroadcastChannel = undefined;
Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
const { restoreBackup } = await import(new URL('backup.js', source));
// What the user is asked about when `next` is imported over `here`.
async function replaced(name, here, next) {
  for (const key of Object.keys(plain)) delete plain[key];
  if (here !== undefined) plain['localkit:' + name] = JSON.stringify(here);
  let asked;
  const start = processorTime();
  await restoreBackup({ ['localkit:' + name]: JSON.stringify(next) }, (question) => { asked = question; return null; });
  return { asked: asked.replaces.join(', '), time: processorTime() - start };
}
const sheet = (rows, more = {}) => ({ savedAt: 5, projectTitle: 'Sheet', sheets: [{ name: 'Sheet', columns: ['a', 'b'], rows }], activeSheet: 0, ...more });
const rows = (count, more = []) => Array.from({ length: count }, (_, at) => [String(at), 'x' + (at % 7), ...more]);

test('an import compares long lists quickly', async () => {
  const snippets = (count, more = {}) => Array.from({ length: count }, (_, at) => ({ name: 'n' + at, body: 'text ' + at, ...more })), count = 16000;
  const cases = {
    'the same sheet': ['autosave-data', sheet(rows(count)), sheet(rows(count)), ''],
    'a sheet with one more row in front': ['autosave-data', sheet(rows(count)), sheet([['new', 'row'], ...rows(count)]), ''],
    'a sheet with one row less': ['autosave-data', sheet(rows(count)), sheet(rows(count).slice(1)), 'open Studio projects'],
    'a sheet with another column': ['autosave-data', sheet(rows(count)), sheet(rows(count, ['c'])), ''],
    'snippets that have got more to them': ['snippets', snippets(count), [{ name: 'new', body: '' }, ...snippets(count, { tag: '' })], ''],
    'snippets with other texts': ['snippets', snippets(count), snippets(count).map((entry) => ({ ...entry, body: entry.body + '!' })), 'snippets'],
    'both in another order': ['snippets', snippets(count), snippets(count, { tag: '' }).reverse(), 'snippets'],
  };
  for (const [about, [name, here, next, expected]] of Object.entries(cases)) {
    const { asked, time } = await replaced(name, here, next);
    assert.equal(asked, expected, about);
    assert.ok(time < 3000, `${about}: ${time} ms`);
  }
});
test('an import still names what it replaces, and nothing that stays', async () => {
  const asks = async (name, here, next) => (await replaced(name, here, next)).asked;
  assert.equal(await asks('favorites', ['a', 'b'], ['c', 'b', 'a']), '');
  assert.equal(await asks('favorites', ['a', 'b'], ['b']), 'favorites');
  assert.equal(await asks('snippets', [{ name: 'n', body: 'x' }], [{ body: 'x', name: 'n' }]), '');
  assert.equal(await asks('snippets', [{ name: 'n', body: 'x' }, { name: 'm', body: 'y' }], [{ name: 'm', body: 'y', tag: 1 }, { name: 'n', body: 'x', tag: 1 }]), '');
  assert.equal(await asks('snippets', [{ name: 'n', body: 'x' }], [{ name: 'n', body: 'z' }]), 'snippets');
  assert.equal(await asks('kanban', { todo: ['a'], doing: [], done: [] }, { todo: ['a', 'b'], doing: [], done: [] }), '');
  assert.equal(await asks('kanban', { todo: ['a'], doing: [], done: [] }, { todo: [], doing: ['a'], done: [] }), 'the kanban board');
  assert.equal(await asks('habits', { list: [{ id: '1', name: 'Run' }], checks: { 1: ['2026-01-01'] } }, { list: [{ id: '1', name: 'Run' }], checks: { 1: ['2026-01-02', '2026-01-01'] } }), '');
  const recipe = { id: 'r', title: 'R', steps: [{ id: 'lowercase', values: {} }] };
  assert.equal(await asks('preferences', { recipes: [recipe] }, { recipes: [{ ...recipe, steps: [...recipe.steps, { id: 'uppercase', values: {} }] }] }), '');
  assert.equal(await asks('preferences', { recipes: [recipe], dropRules: [{ ext: 'ts', tool: 'file-hash' }] }, { recipes: [recipe], dropRules: [] }), 'drop rules');
  assert.equal(await asks('favorites', undefined, ['a']), '');
});
