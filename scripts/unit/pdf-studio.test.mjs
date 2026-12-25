// Parts of PDF Studio: which pictures keep their file on a page, places on turned pages, and what lies under a mark.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { PDFDocument, PDFName } from 'pdf-lib';
import { boxShape, coveredNote, frameShapes, layUnder, lineShape, overlap } from '../../src/shared/pdf-covered.js';
import { hasPlainColours } from '../../src/shared/pdf-image.js';
import { openPdf, pdfSource, removeUnused } from '../../src/shared/pdf-pages.js';
import { placeOnPage, placeSeen, turnedSize } from '../../src/shared/pdf-places.js';
import { CURVES, DISPLAY_P3, SRGB, colourProfile, withPngChunk, withProfile } from '../verification/colour-profiles.mjs';
import { pdfFile } from '../verification/pdf-samples.mjs';

// Only the headers count here.
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001080200000000000000', 'hex'), Buffer.from('0000000049444154', 'hex'), Buffer.alloc(4)]);
const jpeg = (colours) => Buffer.from(`ffd8ffe000104a46494600010100000100010000ffc0${(8 + colours * 3).toString(16).padStart(4, '0')}0800010001${colours.toString(16).padStart(2, '0')}${'011100'.repeat(colours)}ffda0008010100003f0000`, 'hex');
const numbers = (...values) => { const out = Buffer.alloc(values.length * 4); values.forEach((value, i) => out.writeUInt32BE(value, i * 4)); return out; };

test('LK-388 a stamp keeps its file only when its numbers are sRGB colours', async () => {
  const profiles = [
    ['sRGB', true, colourProfile(SRGB)], ['sRGB with a table', true, colourProfile(SRGB, CURVES.table(1024))], ['grey', true, colourProfile(null)],
    ['Display P3', false, colourProfile(DISPLAY_P3)], ['sRGB primaries, gamma 1.8', false, colourProfile(SRGB, CURVES.gamma(1.8))], ['sRGB primaries, gamma 2.2', false, colourProfile(SRGB, CURVES.gamma(2.2))],
    ['linear', false, colourProfile(SRGB, CURVES.gamma(1))], ['grey, gamma 1.8', false, colourProfile(null, CURVES.gamma(1.8))], ['cut off', false, colourProfile(SRGB).subarray(0, 200)], ['empty', false, Buffer.alloc(0)],
  ];
  for (const [name, plain, profile] of profiles) {
    for (const [kind, picture] of [['PNG', withProfile(png, profile)], ['JPEG', profile.length ? withProfile(jpeg(3), profile) : null], ['JPEG in parts', profile.length ? withProfile(jpeg(3), profile, 90) : null]]) {
      if (picture) assert.equal(await hasPlainColours(picture), plain, `${name}, ${kind}`);
    }
  }
  assert.equal(await hasPlainColours(jpeg(1)), true, 'grey JPEG');
  assert.equal(await hasPlainColours(jpeg(3)), true, 'JPEG without a profile');
  assert.equal(await hasPlainColours(jpeg(4)), false, 'CMYK JPEG');
  assert.equal(await hasPlainColours(png), true, 'PNG without a profile');
  const p3 = withProfile(png, colourProfile(DISPLAY_P3));
  for (const [name, plain, picture] of [
    ['sRGB', true, withPngChunk(png, 'sRGB', Buffer.from([0]))],
    ['cICP for sRGB wins over a profile', true, withPngChunk(p3, 'cICP', Buffer.from([1, 13, 0, 1]))],
    ['cICP for Display P3', false, withPngChunk(png, 'cICP', Buffer.from([12, 13, 0, 1]))],
    ['a profile wins over sRGB', false, withPngChunk(p3, 'sRGB', Buffer.from([0]))],
    ['gAMA of sRGB', true, withPngChunk(png, 'gAMA', numbers(45455))], ['gAMA 1.0', false, withPngChunk(png, 'gAMA', numbers(100000))],
    ['cHRM of sRGB', true, withPngChunk(png, 'cHRM', numbers(31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000))],
    ['cHRM of Display P3', false, withPngChunk(png, 'cHRM', numbers(31270, 32900, 68000, 32000, 26500, 69000, 15000, 6000))],
  ]) assert.equal(await hasPlainColours(picture), plain, name);
});

test('a place on a turned page is found from where it is seen, and the other way round', () => {
  const size = { w: 600, h: 800 };
  // The top left corner as it is seen, and a place 10 to the right and 30 down from there, on the page before it is turned
  const places = { 0: [[0, 0], [10, 30]], 90: [[0, 800], [30, 790]], 180: [[600, 800], [590, 770]], 270: [[600, 0], [570, 10]] };
  for (const [rot, [corner, inside]] of Object.entries(places)) {
    assert.deepEqual([placeOnPage(0, 0, rot, size), placeOnPage(10, 30, rot, size)], [corner, inside], rot);
    assert.deepEqual([placeSeen(...corner, rot, size), placeSeen(...inside, rot, size)], [[0, 0], [10, 30]], rot);
  }
  assert.deepEqual([0, 90, 180, 270].map(rot => turnedSize(size, rot).w), [600, 800, 600, 800]);
});

test('outlines of marks lie on each other or beside each other', () => {
  const box = boxShape(10, 10, 20, 10);
  for (const [other, expected, name] of [
    [boxShape(25, 15, 20, 20), true, 'corner'], [boxShape(30, 10, 5, 5), false, 'touching'], [boxShape(0, 0, 100, 100), true, 'around'], [boxShape(12, 12, 1, 1), true, 'inside'],
    [lineShape(0, 0, 40, 30, 1), true, 'slanted line through it'], [lineShape(0, 12, 25, 40, 1), false, 'slanted line past its corner'], [lineShape(15, 15, 15, 15, 3), true, 'dot'], [lineShape(35, 15, 35, 15, 3), false, 'dot beside it'],
    [lineShape(0, 9, 40, 9, 1), false, 'line above it'], [lineShape(0, 9, 40, 9, 3), true, 'thick line above it'],
  ]) assert.deepEqual([overlap(box, other), overlap(other, box)], [expected, expected], name);
  for (const isRound of [false, true]) {
    assert.equal(frameShapes(0, 0, 60, 60, 2, isRound).some(shape => overlap(shape, boxShape(20, 20, 20, 20))), false, 'inside of a frame');
    assert.equal(frameShapes(0, 0, 60, 60, 2, isRound).some(shape => overlap(shape, boxShape(25, -5, 10, 10))), true, 'on its line');
  }
});

// Annotations are { look, rect, more }. Those with a field name in `more` are the fields of the form.
const noted = (notes, { form = '', objects = {}, page = '' } = {}) => pdfFile({
  1: `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${form || notes.flatMap(({ more }, i) => /\/T /.test(more) ? [`${10 + i * 2} 0 R`] : []).join(' ')}] >> >>`,
  2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', 3: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] ${page} /Annots [${notes.map((_, i) => `${10 + i * 2} 0 R`).join(' ')}] >>`,
  ...objects,
  ...Object.fromEntries(notes.flatMap(({ look, rect, more }, i) => [
    [10 + i * 2, `<< /Type /Annot /F 4 /Rect [${rect.join(' ')}] ${more} ${look === undefined ? '' : `/AP << /N ${11 + i * 2} 0 R >>`} >>`],
    [11 + i * 2, ['<< /Subtype /Form /BBox [0 0 100 20] >>', look ?? '']],
  ])),
});
const FIELD = name => `/Subtype /Widget /FT /Tx /T (${name}) /V (Value)`, AREA = '1 0 0 rg 0 0 100 20 re f', STAMP = '/Subtype /Stamp /Contents (Said)';
const lay = async (bytes, shapes, options) => {
  const document = await openPdf(bytes), source = await pdfSource(document), found = await layUnder(source, 0, shapes, options);
  await removeUnused(document);
  const made = await PDFDocument.load(await document.save()), [page] = made.getPages(), key = name => PDFName.of(name);
  const list = page.node.Annots()?.asArray().map(ref => made.context.lookup(ref)) || [], form = made.catalog.lookup(key('AcroForm'));
  return { found, drawn: Object.keys(Object.fromEntries((page.node.Resources()?.lookup(key('XObject'))?.entries() || []))).length, looks: list.map(note => note.lookup(key('AP'))?.lookup(key('N'))?.getContentsSize?.()), contents: list.map(note => note.lookup(key('Contents'))?.decodeText?.()), fields: form ? form.lookup(key('Fields')).size() : null };
};

test('only what lies under a mark becomes part of the page', async () => {
  // Seen from the top left corner: the field at 100, 100 and the annotation at 100, 300
  const bytes = noted([{ look: AREA, rect: [100, 680, 200, 700], more: FIELD('One') }, { look: AREA, rect: [100, 480, 200, 500], more: STAMP }, { look: '/Tx BMC EMC', rect: [300, 680, 400, 700], more: '/Subtype /Widget /FT /Tx /T (Blank)' }]);
  const { found, drawn, fields, looks, contents } = await lay(bytes, [boxShape(150, 110, 10, 10)]);
  assert.deepEqual([found.fields, found.notes, found.above, drawn, fields, looks[0]], [1, 0, 0, 1, 1, AREA.length]);
  assert.deepEqual(contents, ['Said', undefined]);
  const second = await lay(bytes, [boxShape(150, 310, 10, 10)]);
  assert.deepEqual([second.found.fields, second.found.notes, second.drawn, second.fields, second.looks, second.contents[1]], [0, 1, 1, 2, [AREA.length, 0, 11], 'Said']);
  for (const [shapes, name] of [[[], 'no mark'], [[boxShape(0, 0, 90, 90)], 'elsewhere'], [[boxShape(310, 105, 10, 10)], 'a field that shows nothing'], [frameShapes(90, 90, 120, 40, 2), 'a frame around the field']]) {
    const { found, drawn, fields } = await lay(bytes, shapes);
    assert.deepEqual([found.fields, found.notes, found.above, drawn, fields], [0, 0, 0, 0, 2], name);
  }
  const watermark = await lay(bytes, [boxShape(0, 0, 600, 800)], { fields: false });
  assert.deepEqual([watermark.found.fields, watermark.found.notes, watermark.found.above, watermark.fields], [0, 1, 1, 2]);
});

test('what lies below a covered annotation comes along, the only field takes the form with it, and turned pages count as they are seen', async () => {
  const stack = [{ look: AREA, rect: [100, 680, 200, 700], more: FIELD('One') }, { look: AREA, rect: [180, 680, 280, 700], more: STAMP }, { look: AREA, rect: [270, 680, 370, 700], more: STAMP }];
  const { found, drawn, fields } = await lay(noted(stack), [boxShape(240, 105, 5, 5)]);
  assert.deepEqual([found.fields, found.notes, drawn, fields], [1, 1, 2, null], 'the field below the annotation, not the annotation above it');
  assert.deepEqual((await lay(noted(stack), [boxShape(240, 105, 5, 5)], { fields: false })).found.above, 1, 'an annotation on a field that has to stay');
  // Turned to the right by 90 degrees, 100, 700 in the file is seen at 700, 100 from the top left corner.
  const turned = await lay(noted(stack.slice(0, 1), { page: '/Rotate 90' }), [boxShape(685, 120, 5, 5)]);
  assert.deepEqual([turned.found.fields, turned.fields], [1, null]);
  assert.equal((await lay(noted(stack.slice(0, 1), { page: '/Rotate 90' }), [boxShape(120, 105, 5, 5)])).found.fields, 0);
  // An annotation without a drawing is drawn by the reader, above everything.
  assert.equal((await lay(noted([{ rect: [100, 680, 200, 700], more: STAMP }]), [boxShape(110, 105, 5, 5)])).found.above, 1);
});

test('buttons of one choice become part of the page together, and a field with a second box keeps that', async () => {
  const kid = (parent, x) => ({ look: AREA, rect: [x, 680, x + 20, 700], more: `/Subtype /Widget /Parent ${parent} 0 R` });
  const choice = { 4: '<< /FT /Btn /Ff 32768 /T (Choice) /V /A /Kids [10 0 R 12 0 R] >>', 5: '<< /FT /Tx /T (Twice) /V (Value) /Kids [14 0 R 16 0 R] >>' };
  const bytes = noted([kid(4, 100), kid(4, 200), kid(5, 300), kid(5, 400)], { form: '4 0 R 5 0 R', objects: choice });
  const button = await lay(bytes, [boxShape(105, 105, 5, 5)]);
  assert.deepEqual([button.found.fields, button.fields, button.looks.length], [2, 1, 2]);
  const text = await lay(bytes, [boxShape(305, 105, 5, 5)]);
  assert.deepEqual([text.found.fields, text.fields, text.looks.length], [1, 2, 3]);
});

test('the note about covered fields and annotations', () => {
  assert.equal(coveredNote({}), '');
  assert.equal(coveredNote({ fields: 1, notes: 2, above: 1 }), '1 form field under what you added is now part of the page and can no longer be filled in. 2 annotations under what you added are now drawn on the page itself. 1 form field or annotation may cover a part of what you added.');
  assert.match(coveredNote({ fields: 12, above: 12 }), /^12 form fields under what you added are now .* 12 form fields or annotations may cover/);
});

test('Enter works in every dialog that has a field and a button for it', () => {
  // These listen for Enter themselves: Vault Studio with a listener of its own, the password of a PDF with a form. The
  // camera has a button and no field, and in the others there are several parts, each with its own button, or no text field.
  const own = /data-(create-cancel\]', first: '\[data-new-label|change-cancel|import-cancel|password-close|cancel\]', first: '\[data-capture|dock-close|adjust-close|export-close|export-cancel)/;
  const folder = new URL('../../src/', import.meta.url);
  const without = readdirSync(folder).filter((name) => name.endsWith('.js')).flatMap((name) => [...readFileSync(new URL(name, folder), 'utf8').matchAll(/makeDialog\(.*(?:\n\s+closer.*)?/g)].map(([call]) => `${name}: ${call}`)).filter((call) => !/submit: /.test(call) && !own.test(call));
  assert.deepEqual(without, []);
});
