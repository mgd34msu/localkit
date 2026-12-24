// Search and icons of the app itself, with the real tool list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { icon } from '../../src/icons.js';

const source = new URL('../../src/', import.meta.url);
const read = (path) => readFileSync(new URL(path, source), 'utf8');
// Node cannot import JSON the way Vite does, so the lists are put into the text of catalog.js.
const listed = read('catalog.js').replace(/^import (\w+) from '\.\/([^']+\.json)';$/gm, (_, name, file) => `const ${name} = ${read(file)};`);
const { aliases, customIcons, groups, referenceEntries } = await import('data:text/javascript,' + encodeURIComponent(listed));
const definitions = {};
for (const file of readdirSync(new URL('tools/', source))) {
  if (file.endsWith('.js') && !file.endsWith('-worker.js') && file !== 'schema.js') Object.assign(definitions, (await import(new URL('tools/' + file, source))).tools);
}
const catalog = [...new Map(referenceEntries.filter(([id]) => definitions[id]).map(([id, name, group]) => [id, { id, name, group, ...definitions[id] }])).values()];

const { createToolSearch, fileTypeIndex } = await import('../../src/shared/search.js').catch(() => ({ createToolSearch: () => () => [], fileTypeIndex: () => ({}) }));
const find = createToolSearch(catalog, { groupName: (id) => groups[id]?.name || '', opens: aliases });
const names = (query, options) => (find(query, options) || []).map((tool) => tool.name);

test('LK-327 the exact name of every tool puts it first, in any spelling of its spaces and letters', () => {
  assert.ok(catalog.length > 850);
  const opened = Object.fromEntries(catalog.map(({ id }, at) => [id, at % 40]));
  const favorites = catalog.filter((_, at) => at % 7 === 0).map(({ id }) => id);
  for (const { id, name } of catalog) {
    assert.equal(names(name)[0], name);
    assert.equal(names(`  ${name.toUpperCase()} `, { usage: opened, favorites })[0], name, 'also when other tools are used more often');
    assert.ok(names(id).includes(name), id);
  }
});

test('LK-327 ordinary searches put the tool that is meant first', () => {
  for (const [query, wanted] of Object.entries({
    'png to jpg': 'PNG to JPG', 'image to ico': 'Image to ICO', 'jpg to pdf': 'Images to PDF', 'photo to pdf': 'Images to PDF', 'docx to pdf': 'Word to PDF',
    'convert png to webp': 'PNG to WebP', 'json 2 csv': 'JSON to CSV', 'json/csv': 'CSV to JSON', 'merge pdf': 'Merge PDF', 'pdf merge': 'Merge PDF', 'how to split a pdf': 'Split PDF',
    'combine pdf': 'Merge PDF', 'resize image': 'Image Resizer', 'word count': 'Word Counter', wordcount: 'Word Counter', qrcode: 'QR Code Generator', 'base 64': 'Base64 Encoder',
    'e-mail': 'Email Viewer', wifi: 'Wi-Fi QR Code', guid: 'UUID Generator', password: 'Password Generator', emoji: 'Emoji Picker', diff: 'Diff Checker', calendar: 'Calendar Event Generator',
    mortgage: 'Mortgage Calculator', ocr: 'OCR Studio', unzip: 'ZIP Extractor', images: 'Images to PDF', 'json-formatter': 'JSON Formatter', '"word counter"': 'Word Counter',
  })) assert.equal(names(query)[0], wanted, query);
  for (const tool of ['Compress PDF', 'Merge PDF', 'Split PDF', 'Extract Pages', 'Rotate Pages']) assert.ok(names('pdf').slice(0, 10).includes(tool), tool);
  for (const tool of ['GIF Maker', 'GIF Editor', 'Video to GIF']) assert.ok(names('gif').slice(0, 10).includes(tool), tool);
});

test('LK-327 typing mistakes find the tool, and words that mean nothing find none', () => {
  for (const [query, wanted] of Object.entries({
    'jason formatter': 'JSON Formatter', formater: 'JSON Formatter', 'comress pdf': 'Compress PDF', 'pasword generater': 'Password Generator', 'barcode scaner': 'Barcode Scanner',
    calender: 'Calendar Event Generator', 'resise image': 'Image Resizer', markdwon: 'Markdown to PDF', timestmap: 'Timestamp Converter', subtitel: 'Subtitle Studio', comparr: 'Compare PDFs',
  })) assert.equal(names(query)[0], wanted, query);
  for (const query of ['asdfgh', 'constructor', '__proto__', 'ext:constructor', 'xy12zz pdf']) assert.deepEqual(names(query), [], query);
  for (const query of ['', '  ', '-', 'ext:', 'ext:.', 'group:', '"']) assert.equal(find(query), null, `${query} says nothing yet`);
});

test('LK-749 ext: leaves out tools that do not take the file type', () => {
  const accepts = (tool) => (tool.fields || []).map((field) => field.accept || '').join();
  assert.ok(names('ext:pdf').length > 60 && names('ext:pdf').length < 120);
  for (const tool of find('ext:pdf')) assert.ok(/\.pdf\b/.test(accepts(tool)) || tool.id === aliases.pdf, tool.name);
  assert.deepEqual(names('ext:.PDF'), names('ext:pdf'));
  assert.deepEqual(names('ext:zzzz'), []);
  for (const tool of find('ext:mp3')) assert.match(accepts(tool), /audio\/\*/, tool.name);
  assert.ok(names('ext:mp3').includes('Audio Trimmer'));
  const both = names('ext:csv ext:pdf');
  assert.ok(both.includes('Merge PDF') && both.includes('CSV Cleaner'));
  assert.ok(names('ext:csv convert').length < names('convert').length);
  assert.equal(names('ext:pdf merge')[0], 'Merge PDF');
  for (const { group } of find('group:pdf')) assert.equal(group, 'pdf');
  assert.ok(!names('pdf -studio').includes('PDF Studio'));
  const { extensions, mimes } = fileTypeIndex(catalog);
  assert.ok(extensions.get('csv').includes('csv-studio') && mimes.get('image/*').includes('image-convert'));
});

test('LK-708 every icon that the app names exists', () => {
  const missing = icon('no such icon');
  const used = new Set([...Object.keys(groups), ...Object.values(customIcons)]);
  for (const file of readdirSync(source).filter((name) => name.endsWith('.js'))) {
    for (const [, name] of read(file).matchAll(/\bicon(?:\(|: )'([\w-]+)'/g)) used.add(name);
  }
  used.delete('file');
  assert.ok(used.size > 60);
  assert.deepEqual([...used].filter((name) => icon(name) === missing), []);
});
