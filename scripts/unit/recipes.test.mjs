// Running the steps of a recipe, and which field of a tool receives what is passed on.
import './asset-urls.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { customFields, fromStep, mainTextField, takesOnlyText, toStep } from '../../src/shared/fields.js';
import { batchLabels, choiceFor, fillStep, freeTitle, kindOfFiles, missingTool, namedAfter, place, resultFiles, runSteps, secretsAsked, StepError, stepTextField, textAsFile, worksOnText } from '../../src/shared/recipes.js';
import { fileText } from '../../src/shared/results.js';
import { Stopped, untilStopped } from '../../src/shared/stop.js';
import { tools as business } from '../../src/tools/business.js';
import { tools as images } from '../../src/tools/images.js';
import { tools as security } from '../../src/tools/security.js';
import { tools as textkit } from '../../src/tools/textkit.js';

const area = (id, value = '') => ({ id, label: id, type: 'textarea', value });
const line = (id, value = '') => ({ id, label: id, type: 'text', value });
const chooser = (accept = '', multiple = false, id = 'files') => ({ id, label: id, type: 'files', accept, multiple });
const file = (name, content = 'x', type = '') => new File([content], name, { type });
const accepts = (field, one) => !field.accept || field.accept.split(',').some(part => one.name.endsWith(part) || one.type === part);
const tool = (name, fields, run) => ({ name, fields, run });
const recipe = (tools, options = {}) => ({ find: id => tools[id], accepts, ...options });

test('LK-040 a file for the ZIP field of Secret Scanner chooses the ZIP mode, unless the step sets one', async () => {
  const { fields } = security['secret-scanner'], zip = file('a.zip', 'PK', 'application/zip');
  const step = { id: 'secret-scanner', values: {}, kind: 'auto', into: 'input' };
  const { values } = await fillStep({ name: 'Secret Scanner', fields }, step, 0, { files: [zip] }, () => true);
  assert.equal(values.mode, 'ZIP archive');
  assert.deepEqual(values.files, [zip]);
  const field = fields.find(entry => entry.type === 'files');
  assert.deepEqual(choiceFor(field), { mode: 'ZIP archive' });
  assert.deepEqual(choiceFor(field, { mode: 'Text' }), {});
});

test('LK-041 the text of a file tool is a setting, not what the tool works on', () => {
  assert.equal(worksOnText([chooser('.pdf'), line('pages')]), false);
  assert.equal(worksOnText([area('input')]), true);
  assert.equal(worksOnText([area('bio'), chooser('image/*', false, 'logoImage')]), true);
  assert.equal(place([chooser('.pdf'), line('pages')], { files: [file('a.pdf')] }, { accepts }).field.id, 'files');
});

test('LK-043 files are read as the text of a tool without a file field', async () => {
  const tools = { upper: tool('Upper', [area('input', 'SAMPLE')], ({ input }) => input.toUpperCase()) }, steps = [{ id: 'upper', values: {} }];
  assert.equal(await runSteps(steps, { files: [file('a.txt', 'mine')] }, recipe(tools)), 'MINE');
  assert.equal(await runSteps(steps, { files: [file('a.txt', new Uint8Array([0xff, 0xfe, 0x68, 0, 0x69, 0]))] }, recipe(tools)), 'HI');
  await assert.rejects(runSteps(steps, { files: [file('a.bin', new Uint8Array([0, 1, 2, 0]))] }, recipe(tools)), /Step 1 \(Upper\) needs text, but a\.bin is not a text file\./);
  assert.equal(await fileText(file('a.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13]), 'image/png')), null);
});

test('LK-044 pasted text becomes a file for a tool that needs one', async () => {
  const fields = [area('query', 'select 1'), chooser('.csv,.json')], placed = place(fields, { text: 'a,b\n1,2' });
  assert.deepEqual([placed.field.id, placed.value[0].name], ['files', 'input.csv']);
  assert.equal(textAsFile('{"a":1}', fields[1]).name, 'input.json');
  assert.equal(textAsFile('a', chooser('.pdf')), null);
});

test('LK-044 text results of a batch are packed, figures beside a file are not', async () => {
  assert.deepEqual((await resultFiles({ text: 'hello' }, 'in/report.pdf')).map(({ name }) => name), ['report.txt']);
  const blob = new Blob(['same']);
  assert.deepEqual((await resultFiles({ text: 'same', files: [{ name: 'a.txt', blob }] }, 'b')).map(({ name }) => name), ['a.txt']);
  assert.deepEqual((await resultFiles({ stats: { Bytes: 4 }, files: [{ name: 'a.png', blob }] }, 'b')).map(({ name }) => name), ['a.png']);
});

test('LK-047 steps get the values, text and files of the step before', async () => {
  const seen = [];
  const tools = {
    make: tool('Make', [area('input')], ({ input }) => ({ files: [{ name: 'made.pdf', blob: new Blob([input], { type: 'application/pdf' }) }] })),
    read: tool('Read', [chooser('.pdf'), line('pages', 'all')], async ({ files, pages }) => { seen.push(files[0] instanceof File, files[0].name, pages); return files[0].text(); }),
    count: tool('Count', [area('input'), { id: 'times', label: 'times', type: 'number', value: 1 }], ({ input, times }) => String(input.length * times)),
  };
  const steps = [{ id: 'make', values: {} }, { id: 'read', values: { pages: '2' }, kind: 'files', into: 'pages' }, { id: 'count', values: { times: 3 }, kind: 'text', into: 'input' }];
  assert.equal(await runSteps(steps, { text: 'abcd' }, recipe(tools)), '12');
  assert.deepEqual(seen, [true, 'made.pdf', '2']);
  await assert.rejects(runSteps([steps[2], steps[1]], { text: 'abcd' }, recipe(tools)), /Step 2 \(Read\)/);
});

test('LK-734 a run ends when it is stopped, even if the tool goes on', async () => {
  const controller = new AbortController(), said = [];
  const tools = { slow: tool('Slow', [area('input')], (values, { progress }) => new Promise(done => { setTimeout(() => { progress('late'); done('done'); }, 60); })) };
  const work = runSteps([{ id: 'slow', values: {} }], { text: 'a' }, recipe(tools, { signal: controller.signal, say: message => said.push(message) }));
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(work, Stopped);
  await new Promise(done => { setTimeout(done, 90); });
  assert.deepEqual(said, ['Step 1: Slow']);
  await assert.rejects(untilStopped(Promise.resolve(1), AbortSignal.abort()), Stopped);
  assert.equal(await untilStopped(Promise.resolve(1)), 1);
});

test('LK-308 an error names the step and keeps its cause', async () => {
  const cause = new Error('No password given');
  const tools = { bad: tool('Bad', [area('input')], () => { throw cause; }) };
  await assert.rejects(runSteps([{ id: 'bad', values: {} }], { text: 'a' }, recipe(tools)), error => error instanceof StepError && error.cause === cause && error.step === 'Step 1 (Bad)');
});

test('LK-735 a number that 1.1.0 stored as empty is 0, or the default where 0 is not allowed', () => {
  const fields = [{ id: 'count', type: 'number', value: 15, min: 1 }, { id: 'height', type: 'number', value: 600, min: 0 }];
  assert.deepEqual(fromStep(fields, { count: '', height: '' }), { count: 15, height: 0 });
  assert.deepEqual(fromStep(fields, toStep(fields, { count: '', height: 3 })), { count: '', height: 3 });
  assert.equal(fromStep(textkit['keyword-extractor']?.fields || fields, { count: '' }).count, 15);
});

test('recipes and chains fill the same text field, steps of 1.1.0 keep theirs', () => {
  const curl = [line('url'), area('headers')], commit = [line('scope'), area('body')];
  assert.equal(mainTextField(curl).id, 'url');
  assert.equal(mainTextField(commit).id, 'body');
  assert.equal(mainTextField([area('title'), { ...area('chapters'), receives: true }]).id, 'chapters');
  assert.equal(stepTextField({ values: {} }, commit).id, 'scope');
  assert.equal(stepTextField({ values: {}, into: 'body' }, commit).id, 'body');
  assert.equal(stepTextField({ values: {}, into: 'gone' }, commit).id, 'body');
});

test('the results of a batch are named after their input files', async () => {
  const file = (name) => ({ name, blob: new Blob([name]), time: 5 }), names = (output, input, label = batchLabels([input])[0]) => namedAfter(output, label, input).files.map(({ name }) => name);
  assert.deepEqual(names({ files: [file('data.json')] }, 'orders.csv'), ['orders-data.json']);
  assert.deepEqual(names({ files: [file('orders.json'), file('orders-small.png'), file('Orders_2.png'), file('orders2.png')] }, 'orders.csv'), ['orders.json', 'orders-small.png', 'orders_2.png', 'orders-orders2.png']);
  assert.deepEqual(names({ files: [file('page-1.png')] }, '1.pdf'), ['1-page-1.png']);
  assert.deepEqual(names({ files: [file('docs/a.txt'), file('b.txt')] }, 'old.tar.gz'), ['old/docs/a.txt', 'old/b.txt']);
  assert.equal(namedAfter({ files: [file('data.json')] }, 'a', 'a.csv').files[0].time, 5);
  // One name for each input file, also when it gives no result. Files that differ in their ending keep it.
  assert.deepEqual(batchLabels(['photo.jpg', 'Photo.png', 'v1.2 notes', 'readme', 'readme.md', 'x.csv', 'x.csv', 'x-2.csv']), ['photo-jpg', 'Photo-png', 'v1.2 notes', 'readme', 'readme-md', 'x', 'x-3', 'x-2']);
  assert.deepEqual(names({ files: [file('photo.webp')] }, 'photo.jpg', 'photo-jpg'), ['photo-jpg.webp']);
  assert.deepEqual(batchLabels(['März.csv'.normalize('NFC'), 'März.txt'.normalize('NFD')]), ['März-csv'.normalize('NFC'), 'März-txt'.normalize('NFD')]);
  // A text that only lists the files is no result of its own, before and after.
  const listed = namedAfter({ text: 'a.txt\nb.txt', files: [file('a.txt'), file('b.txt')] }, 'pack', 'pack.zip');
  assert.equal(listed.text, 'pack-a.txt\npack-b.txt');
  assert.equal((await resultFiles(listed, 'pack.txt')).length, 2);
  for (const output of ['only text', null, { text: 'a' }, { files: [] }]) assert.equal(namedAfter(output, 'a', 'a.csv'), output);
});

test('a step without a tool is named before the first step runs', async () => {
  const ran = [], tools = { first: tool('First', [area('input')], () => { ran.push(1); return 'x'; }), widget: { name: 'Clock' } };
  await assert.rejects(runSteps([{ id: 'first' }, { id: 'gone' }], { text: 'a' }, recipe(tools)), { message: 'Step 2 (gone) is not a runnable tool.' });
  assert.deepEqual(ran, []);
  const find = (id) => tools[id];
  assert.deepEqual(missingTool([{ id: 'first' }, { id: 'widget' }], find), { index: 1, message: 'Step 2 (Clock) is not a runnable tool.' });
  assert.deepEqual(missingTool([{ id: '' }], find), { index: 0, message: 'Step 1 has no tool.' });
  assert.equal(missingTool([{ id: 'first' }], find), null);
});

test('a recipe gets a name that no other one has', () => {
  assert.equal(freeTitle('Weekly', ['Monthly']), 'Weekly');
  assert.equal(freeTitle('weekly', ['Weekly', 'Weekly (2)']), 'weekly (3)');
  assert.equal(freeTitle('Weekly (2)', ['Weekly', 'Weekly (2)']), 'Weekly (3)');
  assert.equal(freeTitle('Report 2026', ['Report 2026']), 'Report 2026 (2)');
  // A number that LocalKit did not add belongs to the name.
  assert.equal(freeTitle('Budget (2024)', ['Budget (2024)']), 'Budget (2024) (2)');
  assert.equal(freeTitle('Budget (2024)', ['Budget (2024)', 'budget (2024) (2)']), 'Budget (2024) (3)');
  assert.equal(freeTitle('Budget (2024) (2)', ['Budget (2024)', 'Budget (2024) (2)']), 'Budget (2024) (3)');
  assert.equal(freeTitle('Budget (2024)', ['Budget', 'Budget (2024)']), 'Budget (2024) (2)');
  assert.equal(freeTitle('Phase (3)', ['Phase (3)']), 'Phase (3) (2)');
});

test('a recipe asks for needed passwords, and for others only if they were filled in', () => {
  const fields = [area('input'), { id: 'needed', type: 'password' }, { id: 'extra', type: 'password', optional: true }], ids = (step) => secretsAsked({ into: 'input', ...step }, fields).map(({ id }) => id);
  assert.deepEqual(ids({ values: {} }), ['needed']);
  assert.deepEqual(ids({ values: {}, ask: ['extra'] }), ['needed', 'extra']);
  assert.deepEqual(ids({ values: { needed: 'x' } }), []);
  assert.deepEqual(ids({ into: 'needed', values: {} }).length, 0);
});

test('a file that is no text is refused where a tool reads text, whatever its name is', async () => {
  const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13), ran = [];
  const read = async ({ files }) => { ran.push(files[0].name); return { text: await files[0].text() }; };
  const tools = {
    table: tool('Table', [area('input'), chooser('.csv,.tsv,.txt')], read), subtitles: tool('Subtitles', [chooser('.srt,.vtt')], read),
    keys: tool('Keys', [area('input'), chooser('.pem,.der')], read), picture: tool('Picture', [chooser('image/*')], () => ({ files: [{ name: 'made.png', blob: new Blob([png], { type: 'image/png' }) }] })),
  };
  const run = (ids, ...files) => runSteps(ids.map(id => ({ id, values: {} })), { files }, recipe(tools));
  for (const name of ['photo.png', 'renamed.csv']) await assert.rejects(run(['table'], file(name, png)), { message: `Step 1 (Table) needs text, but ${name} is not a text file.` });
  await assert.rejects(run(['table'], file('a.pdf', '%PDF-1.7\nplain characters')), /a\.pdf is not a text file/);
  await assert.rejects(run(['subtitles'], file('film.srt', png)), /Step 1 \(Subtitles\) needs text, but film\.srt/);
  await assert.rejects(run(['picture', 'table'], file('a.png', png)), /Step 2 \(Table\) needs text, but made\.png/);
  assert.deepEqual(ran, []);
  // Text in any encoding and an empty file go on to the tool, and so does everything for a tool that reads other files as well.
  await run(['table'], file('wide.csv', Uint8Array.of(0xff, 0xfe, 97, 0, 44, 0, 98, 0, 10, 0)));
  await run(['table'], file('old.csv', Uint8Array.of(75, 246, 108, 110, 44, 49, 10)));
  await run(['table'], file('empty.csv', ''));
  await run(['keys'], file('key.der', png));
  assert.deepEqual(ran, ['wide.csv', 'old.csv', 'empty.csv', 'key.der']);
});

test('a picture is no input for a tool that needs text, although it could be its logo', async () => {
  const png = file('tiny.png', Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13), 'image/png'), svg = file('a.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/svg+xml');
  const takes = (field, one) => accepts(field, one) || /^image\/\*/.test(field.accept) && one.type.startsWith('image/');
  for (const [id, { fields }] of [...['text-to-pdf', 'markdown-to-pdf', 'html-to-pdf'].map(id => [id, business[id]]), ['logo-qr-generator', images['logo-qr-generator']]]) {
    const fill = (given, index = 0, step = {}) => fillStep({ name: 'Make', fields }, { id, values: {}, into: 'input', ...step }, index, given, takes);
    for (const step of [{}, { into: undefined }]) await assert.rejects(fill({ files: [png] }, 0, step), { message: 'Step 1 (Make) needs text, but tiny.png is not a text file.' }, id);
    await assert.rejects(fill({ files: [png], text: null }, 1), /^Error: Step 2 \(Make\) needs text, but (?:tiny\.png is not a text file|step 1 passed on only files)\.$/, id);
    // The text of a step goes on, also when it comes with a picture, and that of a drawing can be read.
    const both = await fill({ files: [png], text: 'hello' }, 1);
    assert.equal(both.values.input, 'hello');
    assert.equal(Object.values(both.values).some(Array.isArray), false);
    assert.match((await fill({ files: [svg] })).values.input, /^<svg/);
    // With a text of its own, the step takes the picture as a logo.
    const logo = await fill({ files: [png] }, 0, { values: { input: 'mine' } });
    assert.deepEqual([logo.values.input, Object.values(logo.values).filter(Array.isArray)], ['mine', [[png]]]);
  }
  // A tool that the user added may work on the picture and leave the text empty.
  const mine = await fillStep({ name: 'Mine', fields: customFields([area('input'), chooser('image/*')]) }, { id: 'mine', values: {}, into: 'input' }, 0, { files: [png] }, takes);
  assert.deepEqual(mine.values, { files: [png], input: '' });
});

test('a file that can no longer be read is reported with its step', async () => {
  const gone = file('gone.csv', 'a,b'), no = async () => { throw new DOMException('A requested file could not be found.', 'NotFoundError'); };
  gone.slice = () => ({ arrayBuffer: no });
  gone.arrayBuffer = no;
  const run = async () => 'x', tools = { table: tool('Table', [area('input'), chooser('.csv')], run), upper: tool('Upper', [area('input')], run) };
  for (const [id, step] of [['table', 'Step 1 (Table)'], ['upper', 'Step 1 (Upper)']]) await assert.rejects(runSteps([{ id, values: {} }], { files: [gone] }, recipe(tools)), error => error instanceof StepError && error.step === step && error.cause.name === 'NotFoundError' && error.message === `${step}: A requested file could not be found.`);
});

test('a field for texts names nothing but texts', () => {
  for (const accept of ['.csv,.tsv,.txt', '.md,.markdown,text/markdown', '.svg, image/svg+xml', '.JSON,.jsonl', '.sha256sum,.sha256sums,.sha256,.txt']) assert.equal(takesOnlyText({ accept }), true, accept);
  for (const accept of ['', undefined, '*/*', '.pem,.crt,.cer,.der', '.cbor,.bin', 'image/*', '.csv,.parquet', '.docx']) assert.equal(takesOnlyText({ accept }), false, String(accept));
});

test('the kind of files is named by their endings, else by their contents', () => {
  const found = { 'no ending': ['png'], 'a.bin': ['pdf'], 'code.xyz': ['json', 'txt'], conf: ['txt'], odd: [] };
  const kind = (...names) => kindOfFiles(names.map(name => file(name)), one => found[one.name] || []);
  assert.deepEqual(['a.csv', 'letter.txt', 'x.json', 'contract.pdf', 'IMG_1.JPG', 'data.tar.gz', 'a.xlsx'].map(name => kind(name)), ['CSV', 'plain text', 'JSON', 'PDF', 'JPEG', 'GZIP', 'XLSX']);
  assert.deepEqual(['no ending', 'a.bin', 'code.xyz', 'conf', 'odd'].map(name => kind(name)), ['PNG', 'PDF', 'JSON', 'plain text', '']);
  assert.equal(kind('a.csv', 'b.csv'), 'CSV');
  assert.equal(kind('a.csv', 'b.pdf'), 'CSV and PDF');
  assert.equal(kind('a.csv', 'odd'), 'CSV and others');
  assert.equal(kind('a.csv', 'b.pdf', 'c.png', 'd.json'), 'CSV, PDF, PNG and others');
});

test('a field of one line gets the first line that is not blank, and the step says so', async () => {
  const said = [], fields = [line('mac', '00:11')], tools = { list: tool('List', [area('input')], ({ input }) => input), wake: tool('Wake', fields, ({ mac }) => mac), lines: tool('Lines', [area('input')], ({ input }) => input) };
  const run = (id, text) => runSteps([{ id: 'list', values: {} }, { id, values: {} }], { text }, recipe(tools, { say: message => said.push(message) }));
  assert.equal(await run('wake', '\n aa:bb\r\n\ncc:dd\nee:ff\n'), ' aa:bb');
  assert.equal(said.at(-1), '  Wake: takes one line and uses the first of the 3 lines.');
  said.length = 0;
  assert.equal(await run('wake', 'aa:bb\n'), 'aa:bb');
  assert.equal(await run('lines', 'a\nb'), 'a\nb');
  assert.deepEqual(said.filter(message => message.includes('one line')), []);
  // The first step, with the text of the user and with that of a file.
  const first = given => fillStep({ name: 'Wake', fields }, { id: 'wake', values: {} }, 0, given, accepts);
  assert.deepEqual(await first({ text: 'a\nb' }), { values: { mac: 'a' }, notes: ['takes one line and uses the first of the 2 lines.'] });
  assert.equal((await first({ files: [file('a.txt', 'a\nb')] })).values.mac, 'a');
  // Files stay as they are.
  const many = [file('a.pdf'), file('b.pdf')];
  assert.deepEqual((await fillStep({ name: 'Merge', fields: [chooser('.pdf', true)] }, { id: 'merge', values: {} }, 0, { files: many }, accepts)).values.files, many);
});
