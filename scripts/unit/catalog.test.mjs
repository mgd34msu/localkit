// Tool names, categories and duplicates, with the real tool list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { faultIn, usablePart } from '../../src/shared/stored.js';

const source = new URL('../../src/', import.meta.url);
const read = (path) => readFileSync(new URL(path, source), 'utf8');
// Node cannot import JSON the way Vite does, so the lists are put into the text of catalog.js.
const listed = read('catalog.js').replace(/^import (\w+) from '\.\/([^']+\.json)';$/gm, (_, name, file) => `const ${name} = ${read(file)};`);
const { aliases, groups, referenceEntries, subcategoryOf, subcategoryRules } = await import('data:text/javascript,' + encodeURIComponent(listed));
const definitions = {};
for (const file of readdirSync(new URL('tools/', source))) {
  if (file.endsWith('.js') && !file.endsWith('-worker.js') && file !== 'schema.js') Object.assign(definitions, (await import(new URL('tools/' + file, source))).tools);
}
const catalog = referenceEntries.map(([id, name, group]) => ({ id, name, group, ...definitions[id] }));
const { RETIRED } = await import('../../src/shared/retired.js').catch(() => ({ RETIRED: {} }));

test('LK-855 every id is listed once, has a tool, and every name stands for one tool', () => {
  const repeated = (values) => values.filter((value, at) => values.indexOf(value) !== at);
  assert.deepEqual(repeated(catalog.map(({ id }) => id)), []);
  assert.deepEqual(repeated(catalog.map(({ name }) => name.toLowerCase())), []);
  assert.deepEqual(catalog.filter(({ id }) => !definitions[id]).map(({ id }) => id), []);
  assert.deepEqual(Object.keys(definitions).filter((id) => !catalog.some((item) => item.id === id)), []);
  for (const [old, successor] of Object.entries(RETIRED)) assert.ok(!definitions[old] && definitions[successor], old);
  assert.ok(RETIRED['pdf-split-outline']);
});

test('LK-855 stored values of 1.1.0 name the kept tool', () => {
  const old = 'pdf-split-outline', kept = 'pdf-split-bookmarks';
  for (const name of ['favorites', 'history']) assert.deepEqual(usablePart(name, [old, 'a', kept]), [kept, 'a']);
  assert.deepEqual(usablePart('usage', { [old]: 3, [kept]: 4, a: 1 }), { [kept]: 7, a: 1 });
  assert.deepEqual(usablePart('usage', { [old]: 3 }), { [kept]: 3 });
  assert.deepEqual(usablePart('presets', { [old]: { One: {}, Two: { password: 'old' } }, [kept]: { Two: {} } }), { [kept]: { One: {}, Two: {} } });
  for (const name of ['recent', 'your-files']) assert.equal(usablePart(name, [{ id: 'a', name: 'b.zip', tool: old }])[0].tool, kept);
  assert.equal(usablePart('result-gallery', [{ tool: old, text: 'x' }])[0].tool, kept);
  const recipes = [{ id: 'custom-1', title: 'A', steps: [old, { id: old, values: {}, kind: 'auto' }, { id: 'a' }] }];
  const preferences = usablePart('preferences', { theme: 'light', pinnedTools: [old], defaultTools: { pdf: old }, collections: { Mine: [old, kept] }, dropRules: [{ ext: 'pdf', tool: old }], watchRules: [{ ext: 'pdf', action: 'tool:' + old }, { ext: 'a', action: 'drop' }], recipes });
  assert.deepEqual(preferences, {
    theme: 'light', pinnedTools: [kept], defaultTools: { pdf: kept }, collections: { Mine: [kept] }, dropRules: [{ ext: 'pdf', tool: kept }],
    watchRules: [{ ext: 'pdf', action: 'tool:' + kept }, { ext: 'a', action: 'drop' }],
    recipes: [{ id: 'custom-1', title: 'A', steps: [kept, { id: kept, values: {}, kind: 'auto' }, { id: 'a' }] }],
  });
  assert.equal(usablePart('recipe-draft', { steps: [{ id: old }] }).steps[0].id, kept);
  // Other keys and values stay as they are, and a backup of 1.1.0 can be imported.
  const studio = { state: { tool: old } };
  assert.equal(usablePart('autosave-image', studio), studio);
  assert.equal(usablePart('usage', null), null);
  assert.equal(faultIn('favorites', [old]), '');
});

const result = async (id, values) => {
  const tool = definitions[id];
  return (await tool.run({ ...Object.fromEntries(tool.fields.map((field) => [field.id, field.value])), ...values }, {})).stats;
};

test('LK-856 calculators work in every direction their names promise, and the old values give the old result', async () => {
  assert.deepEqual(await result('salary-calculator', {}), { Weekly: 1400, Monthly: 6066.66666667, Annual: 72800 });
  assert.deepEqual(await result('salary-calculator', { per: 'Year', hourly: 72800 }), { Hourly: 35, Weekly: 1400, Monthly: 6066.66666667, Annual: 72800 });
  await assert.rejects(async () => result('salary-calculator', { per: 'Year', hours: 0 }), /nonzero/);
  assert.deepEqual(await result('px-to-rem', {}), { Pixels: 24, REM: 1.5, EM: 1.5 });
  assert.deepEqual(await result('px-to-rem', { unit: 'rem', px: 1.5 }), { Pixels: 24, REM: 1.5, EM: 1.5 });
  assert.equal((await result('voltage-drop-calculator', {}))['Thinnest wire within 3% (AWG)'], '2');
});

test('LK-775 tools stand under the heading that fits them', () => {
  const wanted = {
    'Math & science calculators': ['percentage-calculator', 'percentage-change', 'average-calculator', 'weighted-average', 'aspect-ratio', 'ratio-calculator', 'proportion-calculator', 'math-evaluator', 'voltage-drop-calculator', 'bandwidth-calculator'],
    'Money calculators': ['mortgage-calculator', 'loan-calculator'], 'Date & time': ['age-calculator', 'eta-calculator'], 'Health & body': ['bmi-calculator', 'calorie-calculator'],
    'Annotate & stamp': ['pdf-add-date', 'pdf-attach-files', 'pdf-studio'], 'Layout & print': ['pdf-margins', 'pdf-scale-pages'], 'Merge, split & pages': ['pdf-rotate'], 'Create PDFs': ['images-to-pdf', 'html-to-pdf'],
    'Encoders & codecs': ['url-encoder', 'url-decoder'], 'HTTP, APIs & requests': ['url-parser', 'basic-auth-header'], 'Hashing & checksums': ['hash-generator', 'hash-identifier'],
    'Scanning & privacy': ['secret-scanner'], 'Passwords & secrets': ['secret-generator', 'token-generator'], 'Encryption & vaults': ['aes-cipher'],
    'Resize & batch': ['batch-crop', 'batch-rotate', 'batch-resize'], 'Audio editing': ['extract-audio'],
  };
  for (const [label, ids] of Object.entries(wanted)) {
    for (const id of ids) assert.equal(subcategoryOf(catalog.find((item) => item.id === id)), label, id);
  }
  // Every id that a rule names is a tool of that category.
  for (const [group, rules] of Object.entries(subcategoryRules)) {
    for (const id of rules.flatMap((rule) => rule.ids || [])) assert.equal(catalog.find((item) => item.id === id)?.group, group, id);
    const ids = rules.flatMap((rule) => rule.ids || []);
    assert.equal(new Set(ids).size, ids.length, group);
  }
});

test('names, descriptions and file endings that the review of all entries corrected', async () => {
  const name = (id) => catalog.find((item) => item.id === id).name;
  assert.equal(name('audio-converter'), 'Audio Converter');
  assert.equal(name('zip-browser'), 'ZIP Browser');
  assert.equal(name('grid-calculator'), 'Grid Column Calculator');
  assert.equal(name('colorblind-simulator'), 'Color Vision Comparison');
  for (const item of catalog) assert.doesNotMatch(item.description || '', /Stirling|to slug generator|, without spaces/, item.id);
  assert.match(definitions['csv-chart'].description, /pie/);
  // A plain .gz file is not a tar archive. Nothing reads ODS, and KML is shown as XML.
  assert.equal(aliases.gz, 'decompress-tool');
  assert.equal(aliases['tar.gz'], 'tar-browser');
  assert.equal(aliases.ods, 'file-inspector');
  assert.equal(aliases.kml, 'xml-formatter');
});

test('the root and coin modes that two names promise', async () => {
  assert.deepEqual(await result('exponent-calculator', {}), { Result: 1024 });
  for (const [base, power, wanted] of [[27, 3, 3], [-8, 3, -2], [1000, 3, 10], [1024, 10, 2], [-32, 5, -2], [16, 2, 4]]) assert.deepEqual(await result('exponent-calculator', { mode: 'Root', base, power }), { Result: wanted });
  await assert.rejects(async () => result('exponent-calculator', { mode: 'Root', base: -4, power: 2 }), /odd whole degree/);
  await assert.rejects(async () => result('exponent-calculator', { mode: 'Root', base: 4, power: 0 }), /must not be 0/);
  const coins = await definitions['dice-roller'].run({ kind: 'Coins', sides: 6, count: 50 }, {});
  assert.equal(coins.stats.Heads + coins.stats.Tails, 50);
  assert.match(coins.text, /^(Heads|Tails)(, (Heads|Tails)){49}$/);
  const dice = await definitions['dice-roller'].run({ kind: 'Dice', sides: 6, count: 2 }, {});
  assert.deepEqual(Object.keys(dice.stats), ['Total', 'Rolls']);
});

test('values stored by 1.1.0 lack the new fields and get what 1.1.0 did', async () => {
  const added = { 'salary-calculator': { per: 'Hour' }, 'px-to-rem': { unit: 'px', parent: 16 }, 'exponent-calculator': { mode: 'Power' }, 'dice-roller': { kind: 'Dice' }, 'batch-crop': { ratio: 'Any' }, 'video-rotate': { flip: 'No flip' }, 'stereo-to-mono': { channels: 'Mono' } };
  for (const [id, fields] of Object.entries(added)) {
    assert.deepEqual(definitions[id].upgrade({}), fields, id);
    for (const [field, value] of Object.entries(fields)) {
      assert.equal(definitions[id].fields.find((one) => one.id === field).value, value, id + ' ' + field);
      assert.equal(definitions[id].upgrade({ [field]: 'kept' })[field], 'kept', id + ' ' + field);
    }
  }
});

test('LK-855 LK-857 the search finds the kept tool by the old id and the renamed tools by their new names', async () => {
  const { createToolSearch } = await import('../../src/shared/search.js');
  const search = createToolSearch(catalog, { groupName: (id) => groups[id]?.name || '', opens: aliases });
  const found = (query) => search(query, { favorites: [], history: [], usage: {} }).map((item) => item.id);
  assert.equal(found('pdf-split-outline')[0], 'pdf-split-bookmarks');
  assert.ok(found('split outline').includes('pdf-split-bookmarks'));
  for (const [query, id] of [['Remove Blank Pages', 'pdf-delete-blank'], ['JSON Schema Validator', 'json-schema'], ['PDF Quick Edit', 'pdf-studio'], ['PDF Studio', 'pdf-suite']]) assert.equal(found(query)[0], id, query);
});
