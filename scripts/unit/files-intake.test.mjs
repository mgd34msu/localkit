import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = new URL('../../src/', import.meta.url);
const shared = async (name) => import(new URL(`shared/${name}.js`, source));
const { fileRouter, contentTypes, nameTypes, fieldFit, receivingField, filesFor, shareFiles } = await shared('file-routing').catch(() => ({}));
const { place } = await shared('recipes');
const { textKind } = await shared('text-kind').catch(() => ({}));
const { readCustomTool, customToolName } = await shared('custom-tools').catch(() => ({}));
const { watchFolder } = await shared('folder-watch').catch(() => ({}));
const { saveToFolder } = await shared('folders').catch(() => ({}));

// The catalog as the app builds it. Node cannot import catalog.js, because that imports JSON files.
const definitions = {};
for (const name of readdirSync(new URL('tools/', source)).filter((file) => file.endsWith('.js') && file !== 'schema.js' && !file.endsWith('-worker.js'))) {
  Object.assign(definitions, (await import(new URL(`tools/${name}`, source))).tools || {});
}
const entries = ['reference-catalog.json', 'catalog-additions.json'].flatMap((name) => JSON.parse(readFileSync(new URL(name, source), 'utf8')));
const catalog = entries.filter(([id]) => definitions[id]).map(([id, name, group]) => ({ id, name, group, ...definitions[id] }));
const byID = new Map(catalog.map((item) => [item.id, item]));
const aliases = new Function(`return ${readFileSync(new URL('catalog.js', source), 'utf8').match(/export const aliases = (\{[\s\S]*?\n\});/)[1]}`)();
const router = fileRouter?.(catalog, aliases);

const bytes = (...codes) => Uint8Array.from(codes);
const ascii = (text) => Uint8Array.from(Buffer.from(text, 'latin1'));
const utf16 = (text) => Uint8Array.from(Buffer.from('\ufeff' + text, 'utf16le'));
const named = (name, type = '', content = [], size) => Object.assign(new File([content], name, { type }), size ? { size } : {});
const jpeg = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1), png = bytes(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13), zip = bytes(0x50, 0x4b, 3, 4, 20, 0, 0, 0, 8, 0);
// Ranks the tools for files given as [name, type, content].
function ranked(files, options = {}) {
  const made = files.map(([name, type = '', content = []]) => ({ name, type, size: 100, content })), found = new Map(made.map((file) => [file, contentTypes(Uint8Array.from(file.content))]));
  return router.candidates(made, { ...options, typesOf: (file) => found.get(file) });
}

// ---- File types ----
// These tools show the text of a file in their text box, or read the file in a field that takes any file.
test('LK-288 every type in the table of file types opens a tool that takes it', () => {
  assert.ok(Object.keys(aliases).length > 70);
  for (const [type, id] of Object.entries(aliases)) {
    const item = byID.get(id);
    assert.ok(item, `${type} opens ${id}, which does not exist`);
    if (item.widget) continue;
    const file = { name: `sample.${type}`, type: '' }, field = receivingField(item.fields, [file]);
    if (field) assert.ok(fieldFit(field, file) >= 2 || !field.accept, `${id} has no field that names .${type}`);
    else assert.ok(item.fields.some((entry) => entry.type === 'textarea') && !item.fields.some((entry) => entry.type === 'files'), `${id} has no field for .${type}`);
  }
});
test('LK-288 the types without a reader open a tool that says what they are', () => {
  assert.equal(aliases.ods, 'file-inspector');
  assert.equal(aliases.kml, 'xml-formatter');
  for (const type of ['p12', 'pfx', 'p7b', 'p7c', 'csr']) assert.equal(ranked([[`mine.${type}`]])[0], 'cert-inspector');
});
test('LK-289 archives open in a tool that unpacks them', () => {
  const gzip = bytes(0x1f, 0x8b, 8, 0);
  assert.equal(ranked([['sample.tar', 'application/x-tar']])[0], 'tar-browser');
  assert.equal(ranked([['sample.tar.gz', 'application/gzip', gzip]])[0], 'tar-browser');
  assert.equal(ranked([['sample.tgz', '', gzip]])[0], 'tar-browser');
  assert.equal(ranked([['notes.csv.gz', 'application/gzip', gzip]])[0], 'decompress-tool');
  assert.equal(ranked([['look.cube']])[0], 'lut-applier');
});
test('LK-326 a file goes to the field that names its type', () => {
  const target = (id, name, type = '', values) => receivingField(definitions[id].fields, [{ name, type }], { values })?.id;
  assert.equal(target('lut-applier', 'look.cube'), definitions['lut-applier'].fields.filter((field) => field.type === 'files')[1].id);
  assert.equal(target('lut-applier', 'photo.png', 'image/png'), 'files');
  assert.equal(target('tar-tool', 'backup.tar'), 'archiveFile');
  assert.equal(target('tar-tool', 'photo.png', 'image/png'), 'files');
  assert.equal(target('tar-tool', 'backup.tar', '', { mode: 'Create' }), 'files');
  assert.equal(target('ocr-studio', 'scan.pdf', 'application/pdf'), 'pdfFile');
  assert.notEqual(target('docx-to-pdf', 'photo.png', 'image/png'), 'files');
  // Every option that a file field switches exists.
  for (const item of catalog) for (const field of item.fields || []) for (const [id, value] of Object.entries(field.when || {})) {
    assert.ok(item.fields.find((entry) => entry.id === id)?.options.flat().includes(value), `${item.id}: ${id} has no ${value}`);
  }
});
test('LK-326 a field that takes one file gets the first one that fits', () => {
  const files = [{ name: 'a.png', type: 'image/png' }, { name: 'b.pdf', type: 'application/pdf' }, { name: 'c.pdf', type: 'application/pdf' }];
  assert.deepEqual(filesFor({ type: 'files', accept: '.pdf' }, files).map((file) => file.name), ['b.pdf']);
  assert.deepEqual(filesFor({ type: 'files', accept: '.pdf', multiple: true }, files).map((file) => file.name), ['b.pdf', 'c.pdf']);
  assert.deepEqual(filesFor({ type: 'files', accept: '' }, files).map((file) => file.name), ['a.png']);
});
test('LK-326 a PDF dropped with other files goes to the PDF field, and the others are its attachments', () => {
  const file = (name, type = '') => ({ name, type }), photo = file('a.jpg', 'image/jpeg'), pdf = file('d.pdf', 'application/pdf'), other = file('e.pdf', 'application/pdf'), notes = file('n.txt', 'text/plain');
  const share = (id, ...files) => Object.fromEntries(shareFiles(definitions[id].fields, files).map((entry) => [entry.field.id, entry.files.map((item) => item.name).join()]));
  assert.deepEqual(share('pdf-attach-files', photo, pdf), { files: 'd.pdf', attachments: 'a.jpg' });
  assert.deepEqual(share('pdf-attach-files', pdf, notes, photo), { files: 'd.pdf', attachments: 'n.txt,a.jpg' });
  assert.deepEqual(share('pdf-attach-files', photo, pdf, other), { files: 'd.pdf', attachments: 'a.jpg,e.pdf' });
  assert.deepEqual(share('pdf-attach-files', pdf), { files: 'd.pdf' });
  assert.deepEqual(share('pdf-attach-files', photo, notes), { attachments: 'a.jpg,n.txt' });
  assert.deepEqual(share('sums-verifier', file('disk.iso'), file('disk.sha256sum')), { files: 'disk.sha256sum', data: 'disk.iso' });
  assert.deepEqual(share('zip-create', photo, pdf), { files: 'a.jpg,d.pdf' });
  assert.deepEqual(share('pdf-merge', photo, pdf, other), { files: 'd.pdf,e.pdf' });
  assert.deepEqual(share('text-analyzer', photo), {});
  // What a recipe or 'Send output to' passes on goes to the PDF field first as well.
  const placed = place(definitions['pdf-attach-files'].fields, { files: [photo, pdf, other] }, { accepts: fieldFit });
  assert.deepEqual([placed.field.id, placed.value.map((item) => item.name), placed.left], ['files', ['d.pdf'], 2]);
});

// ---- Ranking ----
test('LK-311 the name decides before the content, whatever is set or used often', () => {
  const defaults = { zip: 'zip-browser' }, usage = { 'zip-tool': 90, 'zip-browser': 90, 'text-analyzer': 90 };
  for (const [name, tool] of [['report.docx', 'docx-to-pdf'], ['plan.xlsx', 'spreadsheet-studio'], ['book.epub', 'epub-reader'], ['slides.pptx', 'pptx-to-pdf']]) {
    assert.equal(ranked([[name, '', zip]], { defaults, usage })[0], tool, name);
  }
  assert.equal(ranked([['files.zip', 'application/zip', zip]], { defaults })[0], 'zip-browser');
  // Without a name ending the content decides, and so does the default for what it shows.
  assert.equal(ranked([['download', '', zip]], { defaults })[0], 'zip-browser');
  assert.equal(ranked([['download.bin', 'application/octet-stream', zip]])[0], 'zip-tool');
  // What else can open the content is still offered.
  assert.ok(ranked([['report.docx', '', zip]]).includes('zip-tool'));
});
test('LK-311 rules and defaults count for every spelling of a type, and an entry for the ending itself goes first', () => {
  const rule = (ext, name, options) => ranked([[name]], { rules: [{ ext, tool: 'file-hash' }], ...options })[0] === 'file-hash';
  for (const spellings of [['jpg', 'jpeg'], ['tif', 'tiff'], ['sqlite', 'sqlite3', 'db'], ['tgz', 'tar.gz'], ['htm', 'html'], ['yml', 'yaml']]) {
    for (const type of spellings) for (const other of spellings) assert.ok(rule(type, `photo.${other}`), `${type} for .${other}`);
  }
  assert.ok(rule('gz', 'x.tgz') && rule('gz', 'x.tar.gz') && rule('gz', 'notes.csv.gz'));
  // A compressed text is no archive.
  assert.ok(!rule('tgz', 'notes.csv.gz'));
  for (const name of ['a.docx', 'a.xlsx', 'a.epub']) assert.ok(!rule('zip', name), name);
  assert.equal(ranked([['photo.jpeg', 'image/jpeg', jpeg]], { defaults: { jpg: 'exif-viewer' } })[0], 'exif-viewer');
  assert.equal(ranked([['photo.jpeg']], { defaults: { jpg: 'exif-viewer', jpeg: 'image-resize' } })[0], 'image-resize');
  assert.equal(ranked([['a.jpg', 'image/jpeg', jpeg], ['b.jpeg', 'image/jpeg', jpeg]], { rules: [{ ext: 'jpg', tool: 'zip-create' }] })[0], 'zip-create');
  assert.equal(router.matching({ name: 'photo.jpeg' }, ['jpg', 'jpeg'], [['png', 'drop'], ['jpg', 'tool:image-compress']]), 'tool:image-compress');
});
test('LK-311 the default is stored for the type of the name', () => {
  assert.equal(router.type({ name: 'my.report.docx' }, ['zip']), 'docx');
  assert.equal(router.type({ name: 'backup.tar.gz' }, ['gz']), 'tar.gz');
  assert.equal(router.type({ name: 'v1.2.weird' }, ['zip']), 'weird');
  assert.equal(router.type({ name: 'download' }, ['zip']), 'zip');
});
test('LK-738 UTF-16 text is text and not MP3', () => {
  const reg = utf16('Windows Registry Editor Version 5.00\r\n');
  assert.deepEqual(contentTypes(reg), ['txt']);
  assert.deepEqual(contentTypes(Uint8Array.from(Buffer.from(reg).swap16())), ['txt']);
  assert.equal(ranked([['settings.reg', '', reg]])[0], 'text-analyzer');
  assert.ok(!ranked([['notes.txt', 'text/plain', reg]]).slice(0, 5).includes('audio-inspector'));
  // The letters of windows-1252 are text as well. (Node 22 decodes its bytes 80 to 9f wrongly, browsers do not.)
  assert.deepEqual(contentTypes(ascii('Gr\xf6\xdfe: 5')), ['txt']);
  assert.deepEqual(contentTypes(Uint8Array.from({ length: 256 }, (_, index) => index)), []);
  assert.deepEqual(contentTypes(ascii('{\\rtf1 Hello}')), ['rtf', 'txt']);
});
test('LK-738 real MP3 frames are still recognised', () => {
  for (const second of [0xfb, 0xfa, 0xf3, 0xf2, 0xe3]) assert.equal(contentTypes(bytes(0xff, second, 0x90, 0, 0, 0, 0, 0))[0], 'mp3', second.toString(16));
  assert.equal(contentTypes(Uint8Array.from([...ascii('ID3'), 3, 0, 0, 0, 0, 0, 0]))[0], 'mp3');
  for (const second of [0xfe, 0xf1, 0xfd, 0xeb]) assert.notEqual(contentTypes(bytes(0xff, second, 0x90, 0, 0, 0, 0, 0))[0], 'mp3', second.toString(16));
  assert.equal(ranked([['track', '', bytes(0xff, 0xfb, 0x90, 0)]])[0], 'audio-inspector');
});
test('LK-739 a rule counts for several files when it fits all of them and its tool takes several', () => {
  const two = [['a.png', 'image/png', png], ['b.png', 'image/png', png]], rules = [{ ext: 'png', tool: 'zip-create' }, { ext: '.JPG', tool: 'zip-create' }];
  assert.equal(ranked([two[0]], { rules })[0], 'zip-create');
  assert.equal(ranked(two, { rules })[0], 'zip-create');
  assert.equal(ranked([two[0], ['c.jpg', 'image/jpeg', jpeg]], { rules })[0], 'zip-create');
  assert.equal(ranked([two[0], ['c.gif', 'image/gif']], { rules })[0], 'batch-images');
  assert.equal(ranked([['a.pdf'], ['b.pdf']], { rules: [{ ext: 'pdf', tool: 'pdf-to-images' }] })[0], definitions['pdf-to-images'].fields[0].multiple ? 'pdf-to-images' : 'pdf-merge');
  assert.equal(ranked([two[0]], { rules, defaults: { png: 'image-resize' } })[0], 'zip-create');
});
test('LK-740 several pictures open the batch tool', () => {
  const photo = (name) => [name, 'image/jpeg', jpeg];
  assert.equal(ranked([photo('a.jpg'), photo('b.jpg')])[0], 'batch-images');
  assert.equal(ranked([['a.png', 'image/png', png], ['b.png', 'image/png', png], ['c.png', 'image/png', png]], { usage: { 'remove-metadata': 50 } })[0], 'batch-images');
  assert.equal(ranked([['a.pdf', 'application/pdf'], ['b.pdf', 'application/pdf']])[0], 'pdf-merge');
  assert.equal(ranked([photo('a.jpg'), ['b.docx', '', zip]])[0], 'zip-create');
});
test('LK-740 files of different types open Create ZIP unless a tool names all their types', () => {
  const pdf = ['d.pdf', 'application/pdf', ascii('%PDF-1.7')], others = [['a.jpg', 'image/jpeg', jpeg], ['w.docx', '', zip], ['v.mp4', 'video/mp4'], ['s.wav', 'audio/wav'], ['n.txt', 'text/plain', ascii('hello')], ['c.csv', 'text/csv', ascii('a,b')], ['z.zip', 'application/zip', zip], ['p.srt'], ['data.bin', '', bytes(0, 1, 2)]];
  for (const other of others) for (const files of [[pdf, other], [other, pdf], [other, ['b' + other[0], ...other.slice(1)], pdf]]) {
    const ids = ranked(files), names = files.map(([name]) => name).join();
    assert.equal(ids[0], 'zip-create', names);
    assert.ok(ids.includes('pdf-attach-files'), names);
  }
  // A field for any file says nothing about these files, whichever tool it belongs to.
  const any = { id: 'any', fields: [{ id: 'files', type: 'files', accept: '.pdf' }, { id: 'more', type: 'files', accept: '*/*', multiple: true }] }, both = { id: 'both', fields: [{ id: 'files', type: 'files', accept: '.pdf,.jpg', multiple: true }] };
  const pick = (...items) => fileRouter([{ id: 'zip-create', fields: [] }, ...items], {}).candidates([{ name: 'a.jpg' }, { name: 'd.pdf' }]);
  assert.deepEqual(pick(any), ['zip-create', 'any']);
  assert.deepEqual(pick(any, both), ['both', 'any']);
});
test('LK-326 a picture is not offered to tools that only take one as a logo', () => {
  const offered = ranked([['photo.png', 'image/png', png]]).slice(0, 8);
  assert.equal(offered[0], 'image-convert');
  for (const id of offered) assert.ok(receivingField(definitions[id].fields, [{ name: 'photo.png', type: 'image/png' }]), id);
  for (const id of ['text-to-pdf', 'markdown-to-pdf', 'docx-to-pdf', 'pptx-to-pdf']) assert.ok(!offered.includes(id), id);
});
test('LK-311 name endings', () => {
  assert.deepEqual(nameTypes('Backup.TAR.GZ'), ['tar.gz', 'gz']);
  assert.deepEqual(nameTypes('Dockerfile'), ['dockerfile']);
  assert.deepEqual(nameTypes('.env'), ['env']);
});

// ---- Text ----
test('LK-733 dates and phone numbers are no maths, and every kind names tools that exist', () => {
  const kinds = [
    ['date', '2026-01-05', '20.12.2026', '12/20/2026', '2026-01-05T12:30:00Z', '1 January 2026'], ['phone', '415-555-0132', '(415) 555-0132', '+44 20 7946 0018', '030/1234567', '555-0132'],
    ['math', '1200-300', '3*4+2', '(1+2)*3', '100/4/2'], ['key=value', 'A=1\nB=2', 'NAME="two words"\n# comment\nPORT=8080'], ['JSON', '{"a":1}'], ['CSV', 'a,b\n1,2', '"a, b",c\n1,2'],
  ];
  for (const [kind, ...texts] of kinds) for (const text of texts) {
    const { label, ids } = textKind(text);
    if (text === '1 January 2026') continue;
    assert.ok(label.includes(kind), `${text}: ${label}`);
    assert.ok(ids.length, `${text}: no tools`);
    for (const id of ids) assert.ok(byID.has(id), `${id} does not exist`);
  }
  assert.equal(textKind('A=1\nB=2').ids[0], 'env-studio');
  assert.notEqual(textKind('2026-01-05').ids[0], 'math-evaluator');
});
test('LK-762 a letter is not a table', () => {
  for (const text of ['Dear Sam,\nthank you for the invoice.\nBest', 'Hello Anna,\nbye now,\nRegards,', 'One, two\nthree']) assert.ok(!textKind(text).ids.includes('csv-studio'), text);
  assert.equal(textKind('name,city\nAda,London').ids[0], 'csv-studio');
  assert.equal(textKind('name\tcity\nAda\tLondon').ids[0], 'csv-studio');
  assert.equal(textKind('  '), null);
});

// ---- Custom tools ----
const custom = (entry) => ({ id: 'my-tool', name: 'My tool', fields: [{ id: 'input', label: 'Text' }], run: '({ input }) => ({ text: input })', ...entry });
test('LK-310 a definition is read in any usual form or refused with a reason', () => {
  const [field] = readCustomTool(custom({ fields: [{ id: 'files', type: 'files', accept: ['.csv', '.txt'] }] })).fields;
  assert.equal(field.accept, '.csv,.txt');
  assert.deepEqual(readCustomTool(custom({ fields: [{ id: 'mode', type: 'select', options: ['A', ['b', 'B']] }] })).fields[0].options, [['A', 'A'], ['b', 'B']]);
  assert.equal(readCustomTool(custom()).start({ input: 'x' }).text, 'x');
  for (const [entry, reason] of [
    [null, /not an object/], [custom({ id: '' }), /no id/], [custom({ fields: 'input' }), /not a list/], [custom({ fields: [null] }), /field 1/], [custom({ fields: [{ label: 'x' }] }), /field 1 has no id/],
    [custom({ fields: [{ id: 'mode', type: 'select' }] }), /no list of options/], [custom({ fields: [{ id: 'mode', type: 'select', options: [] }] }), /no list of options/], [custom({ run: '' }), /no run function/], [custom({ run: '((' }), /has an error/], [custom({ run: '5' }), /not a function/], [custom({ fields: [{ id: 'a' }, { id: 'a' }] }), /two fields/],
  ]) assert.throws(() => readCustomTool(entry), reason);
  assert.equal(customToolName(null), 'a tool without a name');
});
test('LK-310 a stored definition that ran on 1.1.0 still loads', () => {
  const read = (entry) => readCustomTool(custom(entry), undefined, { stored: true }), ids = (fields) => read({ fields }).fields.map((field) => field.id);
  assert.deepEqual(ids([{ id: 'input' }, { type: 'text', label: 'just text' }, { id: ' ' }]), ['input', 'field-2', 'field-3']);
  assert.deepEqual(ids([{ id: 'field-2' }, { label: 'x' }]), ['field-2', 'field-3']);
  // 1.1.0 handed over the last of the fields that share an id.
  assert.deepEqual(ids([{ id: 'a' }, { id: 'b' }, { id: 'a' }]), ['field-1', 'b', 'a']);
  assert.deepEqual(read({ fields: [{ id: 'mode', type: 'select', options: [] }] }).fields[0].options, []);
  assert.equal(read({ id: ' spaced ' }).id, ' spaced ');
  assert.throws(() => read({ fields: [{ id: 'mode', type: 'select' }] }), /no list of options/);
});
test('LK-754 the id of a built-in tool is refused', () => {
  assert.throws(() => readCustomTool(custom({ id: 'json-formatter' }), (id) => id === 'json-formatter'), /built-in tool has this id/);
});

// ---- Folders ----
const error = (name) => Object.assign(new Error(name), { name });
// A folder in memory with the functions of a folder handle. Files are { text, modified }, folders are such folders.
function memoryFolder(content = {}, { failOn = () => null } = {}) {
  const items = new Map(Object.entries(content));
  const fileHandle = (name) => ({
    kind: 'file', name,
    getFile: async () => { if (!items.has(name)) throw error('NotFoundError'); return new File([items.get(name).text], name, { lastModified: items.get(name).modified ?? 1 }); },
    createWritable: async () => {
      let text = '';
      return { write: async (blob) => { const reason = failOn(name); if (reason) throw error(reason); text += await blob.text(); }, close: async () => { items.set(name, { text }); }, abort: async () => {} };
    },
  });
  const get = (kind) => async (name, { create = false } = {}) => {
    const item = items.get(name);
    if (!item && !create) throw error('NotFoundError');
    if (item && (item.kind === 'directory') !== (kind === 'directory')) throw error('TypeMismatchError');
    if (!item) items.set(name, kind === 'directory' ? memoryFolder({}, { failOn }) : { text: '' });
    return kind === 'directory' ? items.get(name) : fileHandle(name);
  };
  return {
    kind: 'directory', items, getFileHandle: get('file'), getDirectoryHandle: get('directory'), removeEntry: async (name) => { items.delete(name); },
    async* values() { for (const [name, item] of [...items]) yield item.kind === 'directory' ? item : fileHandle(name); },
    async* entries() { for (const [name, item] of [...items]) yield [name, item.kind === 'directory' ? item : fileHandle(name)]; },
  };
}
const content = (folder) => Object.fromEntries([...folder.items].map(([name, item]) => [name, item.kind === 'directory' ? content(item) : item.text]));
const outputs = (...names) => names.map((name) => ({ name, blob: new Blob([`new ${name}`]) }));
test('LK-051 subfolders are made and nothing is overwritten', async () => {
  const folder = memoryFolder({ 'top.txt': { text: 'old' }, de: memoryFolder({ 'readme.txt': { text: 'alt' } }) });
  const { saved, renamed, failed } = await saveToFolder(folder, outputs('en/readme.txt', 'de/readme.txt', 'top.txt', 'top.txt', 'a/b/c.tar.gz'));
  assert.deepEqual(content(folder), {
    'top.txt': 'old', 'top-2.txt': 'new top.txt', 'top-3.txt': 'new top.txt', en: { 'readme.txt': 'new en/readme.txt' }, de: { 'readme.txt': 'alt', 'readme-2.txt': 'new de/readme.txt' }, a: { b: { 'c.tar.gz': 'new a/b/c.tar.gz' } },
  });
  assert.equal(saved.length, 5);
  assert.deepEqual(renamed, ['de/readme-2.txt', 'top-2.txt', 'top-3.txt']);
  assert.deepEqual(failed, []);
});
test('LK-051 names that leave the folder, clash with a file or cannot be written', async () => {
  const folder = memoryFolder({ docs: { text: 'a file' }, 'x.txt': memoryFolder() }, { failOn: (name) => name === 'bad.txt' && 'UnknownError' });
  const { saved, failed } = await saveToFolder(folder, outputs('../../up.txt', '/root.txt', 'docs/a.txt', 'x.txt', 'bad.txt', 'last.txt'));
  assert.deepEqual(content(folder), { docs: 'a file', 'x.txt': {}, 'up.txt': 'new ../../up.txt', 'root.txt': 'new /root.txt', 'docs-2': { 'a.txt': 'new docs/a.txt' }, 'x-2.txt': 'new x.txt', 'last.txt': 'new last.txt' });
  assert.equal(saved.length, 5);
  assert.deepEqual(failed.map((entry) => entry.name), ['bad.txt']);
});
test('LK-051 a full disk ends the saving and counts what is written', async () => {
  const folder = memoryFolder({}, { failOn: (name) => name === 'b.txt' && 'QuotaExceededError' });
  const { saved, failed } = await saveToFolder(folder, outputs('a.txt', 'b.txt', 'c.txt'));
  assert.deepEqual([saved, failed.map((entry) => entry.name), content(folder)], [['a.txt'], ['b.txt', 'c.txt'], { 'a.txt': 'new a.txt' }]);
});

const until = async (test, what) => {
  for (const end = Date.now() + 30000; !test(); await new Promise((resolve) => setTimeout(resolve, 5))) assert.ok(Date.now() < end, `no ${what}`);
};
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
test('LK-045 files that arrive together are opened one after another', async () => {
  const folder = memoryFolder({ 'old.pdf': { text: 'old' } }), opened = [];
  let busy = 0, most = 0, allowed = true, waited = 0;
  const watcher = await watchFolder(folder, {
    every: 10, mayOpen: () => allowed, onWait: () => { waited++; }, onSkip: () => {}, onLost: () => {},
    async open([file]) { most = Math.max(most, ++busy); await pause(15); opened.push(file.name); busy--; return { done: [file] }; },
  });
  try {
    for (const name of ['jan.pdf', 'feb.pdf', 'mar.pdf']) folder.items.set(name, { text: name, modified: 5 });
    await until(() => opened.length === 3, 'three files');
    await pause(60);
    assert.deepEqual([opened.sort(), most], [['feb.pdf', 'jan.pdf', 'mar.pdf'], 1]);
    // They wait while the user is busy, and a changed file is opened again.
    allowed = false;
    folder.items.set('jan.pdf', { text: 'changed', modified: 9 });
    await until(() => waited > 0, 'message about waiting');
    await pause(40);
    assert.equal(opened.length, 3);
    allowed = true;
    await until(() => opened.length === 4, 'changed file');
  } finally { watcher.stop(); }
});
test('LK-045 a file that was not finished is tried again, three times at most', async () => {
  const folder = memoryFolder(), offered = [], skipped = [];
  const watcher = await watchFolder(folder, { every: 5, mayOpen: () => true, onWait() {}, onSkip: (names) => skipped.push(...names), onLost() {}, open: async (files) => { offered.push(files[0].name); return { done: [], failed: [files[0]] }; } });
  try {
    folder.items.set('left.pdf', { text: 'x', modified: 5 });
    await until(() => skipped.length, 'skipped file');
    await pause(40);
    assert.deepEqual([offered, skipped], [['left.pdf', 'left.pdf', 'left.pdf'], ['left.pdf']]);
  } finally { watcher.stop(); }
});
test('LK-045 a folder that is gone ends the watching', async () => {
  const folder = memoryFolder();
  let lost = 0;
  const watcher = await watchFolder(folder, { every: 5, mayOpen: () => true, onWait() {}, onSkip() {}, onLost: () => { lost++; }, open: async (files) => ({ done: files }) });
  const gone = () => ({ [Symbol.asyncIterator]: () => ({ next: async () => { throw error('NotFoundError'); } }) });
  Object.assign(folder, { values: gone, entries: gone });
  await until(() => lost, 'message');
  await pause(30);
  assert.equal(lost, 1);
  watcher.stop();
});
