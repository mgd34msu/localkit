import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PDFDocument, PDFName, StandardFonts, degrees } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  assemblePdf, assemblyNote, documentInfo, drawFormValues, drawOnView, embedView, flattenForm, openPdf, pageView, pdfSource, removeAttachments, removeMetadata, removeScripts, removeUnused,
} from '../../src/shared/pdf-pages.js';
import {
  answersKept, answersPdf, answersShown, formattedPdf, formattedShown, manualPdf, metadataPdf, oddActionsPdf, pdfFile, scriptsPdf, viewKinds, viewsPdf, wholePdf,
} from '../verification/pdf-samples.mjs';
import { files as fontFiles } from '../../src/shared/pdf-text.js';
import { readPdf } from '../verification/pdf-read.mjs';

const load = (bytes) => PDFDocument.load(bytes, { updateMetadata: false });
const entries = (document, pages) => pages.map((page) => ({ document, index: page - 1 }));
const everyNumber = (count) => Array.from({ length: count }, (_, i) => i + 1);
const assemble = async (list, options) => {
  const { document, report } = await assemblePdf(list, options);
  return { ...(await readPdf(await document.save())), report };
};
const near = (actual, expected, message) => actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 0.01, `${message}: ${actual} is not ${expected}`));
const viewer = async (bytes) => getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
// Where pdf.js shows each text: { text: [x, y of its baseline from the top left, angle] }
async function shownText(bytes, number) {
  const page = await (await viewer(bytes)).getPage(number);
  const viewport = page.getViewport({ scale: 1 });
  const shown = {};
  for (const item of (await page.getTextContent()).items) {
    if (!item.str?.trim()) continue;
    const [a, b, , , x, y] = item.transform;
    const start = viewport.convertToViewportPoint(x, y), end = viewport.convertToViewportPoint(x + a, y + b);
    shown[item.str] = [...start, (Math.round((Math.atan2(end[1] - start[1], end[0] - start[0]) * 180) / Math.PI) + 360) % 360];
  }
  return shown;
}

test('LK-015 LK-123 LK-011 a page that was left out is nowhere in the new file', async () => {
  const source = await load(manualPdf(5));
  const { text, loose, links, document } = await assemble(entries(source, [1, 2, 4, 5]));
  assert.equal(document.getPageCount(), 4);
  assert.equal(loose, 0);
  for (const n of [1, 2, 4, 5]) for (const word of ['SECRET PAGE', 'OWNVALUE', 'SPOKEN']) assert.ok(text.includes(`${word} ${n}`), `${word} ${n} is missing`);
  for (const word of ['SECRET PAGE 3', 'OWNVALUE 3', 'SPOKEN 3', 'Chapter 3', 'HIDDEN LAYER 3']) assert.ok(!text.includes(word), `${word} is still there`);
  assert.ok(!links.flat().includes(0), 'a link leads to a page that is not in the file');
});

test('LK-015 a single page keeps only itself, also when its document is read once for many parts', async () => {
  const source = await pdfSource(await load(manualPdf(5)));
  for (let index = 0; index < 5; index++) {
    const { text, loose } = await assemble([{ document: source, index }], { part: true });
    assert.deepEqual([...text.matchAll(/SECRET PAGE (\d)/g)].map((match) => Number(match[1])), [index + 1]);
    assert.equal(loose, 0);
    assert.ok(!text.includes('INVOICE CONTENT'));
  }
});

test('LK-015 pages that an earlier version left in the file do not come along', async () => {
  const bytes = pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 200 200] >>',
    3: '<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Annots [5 0 R] >>', 4: ['<< >>', 'BT (KEPT) Tj ET'],
    5: '<< /Type /Annot /Subtype /Link /Rect [0 0 9 9] /Dest [6 0 R /Fit] >>',
    6: '<< /Type /Page /Parent 2 0 R /Contents 7 0 R >>', 7: ['<< >>', 'BT (LEFTOVER) Tj ET'],
  });
  const { text, loose } = await assemble(entries(await load(bytes), [1]));
  assert.ok(text.includes('KEPT') && !text.includes('LEFTOVER'));
  assert.equal(loose, 0);
});

test('LK-015 no file is made when the text of a left-out page could not be taken out', async () => {
  const bytes = pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 2 /Kids [3 0 R 6 0 R] /MediaBox [0 0 200 200] >>',
    3: '<< /Type /Page /Parent 2 0 R /Contents 4 0 R /OwnExtra << /Backup 7 0 R >> >>', 4: ['<< >>', 'BT (KEPT) Tj ET'],
    6: '<< /Type /Page /Parent 2 0 R /Contents 7 0 R >>', 7: ['<< >>', 'BT (OTHER PAGE) Tj ET'],
  });
  const source = await load(bytes);
  await assert.rejects(assemblePdf(entries(source, [1])), /could not be taken out/);
  assert.equal((await assemble(entries(source, [1, 2]))).document.getPageCount(), 2);
});

test('LK-123 LK-078 form fields, bookmarks, labels, tags and title come along', async () => {
  const { form, bookmarks, links, document, text } = await assemble(entries(await load(manualPdf(5)), [4, 2, 1, 3, 5]));
  assert.deepEqual(form, { Shared: 'SHAREDVALUE', 'Own.1': 'OWNVALUE 1', 'Own.2': 'OWNVALUE 2', 'Own.3': 'OWNVALUE 3', 'Own.4': 'OWNVALUE 4', 'Own.5': 'OWNVALUE 5' });
  assert.deepEqual(bookmarks, [['Chapter 1', 3, []], ['Chapter 2', 2, [['Chapter 3', 4, []]]], ['Chapter 4', 1, []], ['Chapter 5', 5, []], ['Website', 'https://example.test/', []]]);
  assert.deepEqual(links[2], [2, 4, 1, 5]);
  assert.equal(document.getTitle(), 'Manual with Umlaut \xfc');
  assert.ok(text.includes('RUNS OVER ONE AND TWO'));
  assert.deepEqual(await (await viewer(await document.save())).getPageLabels(), ['A-8', 'ii', 'i', 'A-7', 'A-9']);
});

test('LK-123 a bookmark without its page goes, a heading above a kept bookmark stays', async () => {
  const { bookmarks, report } = await assemble(entries(await load(manualPdf(5)), [1, 3]));
  assert.deepEqual(bookmarks, [['Chapter 1', 1, []], ['Chapter 2', '', [['Chapter 3', 2, []]]], ['Website', 'https://example.test/', []]]);
  assert.match(assemblyNote(report), /^\d+ links? and \d bookmarks? to pages that are not in the new file were removed\./);
});

test('LK-123 the document that others are added to keeps its title, language, opening page and field names at every position', async () => {
  const [main, added] = [await load(wholePdf('MAIN')), await load(wholePdf('ADDED'))];
  const [one, two] = [entries(main, [1, 2]), entries(added, [1, 2])];
  const says = ({ document, form, text }) => {
    const { catalog } = document, held = (name) => catalog.lookup(PDFName.of(name)), numberOf = (place) => document.getPages().findIndex((page) => page.ref === place.get(0)) + 1;
    const alone = ['COLOURS', 'XMP', 'VIEW'].flatMap((word) => ['MAIN', 'ADDED'].map((name) => `${name} ${word}`)).filter((words) => text.includes(words));
    return { title: document.getTitle(), author: document.getAuthor(), language: held('Lang')?.decodeText(), opens: held('OpenAction') ? numberOf(held('OpenAction')) : null, prefs: Boolean(held('ViewerPreferences')), actions: Boolean(held('AA')), place: numberOf(held('Names').lookup(PDFName.of('Dests')).lookup(PDFName.of('Names')).lookup(1)), alone, form };
  };
  const expected = { title: 'MAIN TITLE', author: 'MAIN AUTHOR', language: 'MAIN-LANG', prefs: true, actions: true, alone: ['MAIN COLOURS', 'MAIN XMP', 'MAIN VIEW'], form: { Name: 'MAIN VALUE', Name_2: 'ADDED VALUE' } };
  for (const [list, opens] of [[[...two, ...one], 4], [[one[0], ...two, one[1]], 4], [[...one, ...two], 2]]) {
    assert.deepEqual(says(await assemble(list, { main })), { ...expected, opens, place: opens });
    assert.deepEqual(says(await assemble(list, { main: await pdfSource(main) })), { ...expected, opens, place: opens }, 'the same for a document that was read before');
  }
  // The page that the main document opens with is not in the new file.
  assert.equal(says(await assemble([...two, one[0]], { main })).opens, null);
  // Files that count the same: the first page decides, and nothing is said about the whole file that is true only for a part.
  const equal = says(await assemble([...two, ...one]));
  assert.deepEqual(equal, { title: 'ADDED TITLE', author: 'ADDED AUTHOR', language: 'ADDED-LANG', opens: null, prefs: true, actions: false, place: 2, alone: [], form: { Name: 'ADDED VALUE', Name_2: 'MAIN VALUE' } });
});

test('LK-123 LK-014 a file for fast web view opens with its title and author, which can still be removed', async () => {
  const fast = { fastView: true };
  const bytes = manualPdf(3, fast);
  assert.equal(documentInfo(await load(bytes)).Title, '', 'pdf-lib finds the title by itself now, so openPdf can be simpler');
  const manual = { Title: 'Manual with Umlaut \xfc', Author: 'Jane Author', Subject: '', Keywords: '' };
  for (const file of [bytes, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), Buffer.concat([Buffer.from('mail header\n'), bytes]), Buffer.concat([bytes, Buffer.alloc(3000, 10)]), manualPdf(3)]) {
    assert.deepEqual(documentInfo(await openPdf(file)), manual);
  }
  const { document } = await assemblePdf(entries(await openPdf(bytes), [1, 3]));
  assert.equal(document.getTitle(), manual.Title);

  const cleaned = await openPdf(metadataPdf(undefined, fast));
  assert.equal(documentInfo(cleaned).Author, 'INFOAUTHOR');
  await removeMetadata(cleaned);
  assert.doesNotMatch((await readPdf(await cleaned.save())).text, /INFOAUTHOR|COMPANYFIELD|DOCUMENTAUTHOR/);
});

test('LK-123 a file whose end points nowhere still opens, and an encrypted one is always recognised', async () => {
  const damaged = (from, to) => Buffer.from(manualPdf(2, { fastView: true }).toString('latin1').replace(from, to), 'latin1');
  for (const file of [damaged(/startxref\n\d+\n%%EOF\n$/, ''), damaged(/startxref\n\d+(?=\n%%EOF\n$)/, 'startxref\n99999999'), damaged(/startxref\n\d+(?=\n%%EOF\n$)/, 'startxref\n40')]) {
    const document = await openPdf(file);
    assert.equal(document.getPageCount(), 2);
    assert.equal(documentInfo(document).Title, '');
  }
  const locked = (trailer, options) => pdfFile({ 1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>', 3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 9 9] >>', 4: '<< /Filter /Standard /V 5 /R 6 >>' }, trailer, options);
  for (const options of [undefined, { fastView: true }]) {
    await assert.rejects(openPdf(locked('/Root 1 0 R /Encrypt 4 0 R', options)), /is encrypted/);
    assert.equal((await openPdf(locked('/Root 1 0 R /Encrypt 5 0 R', options))).getPageCount(), 1, 'nothing is behind the entry');
  }
});

test('LK-123 fields with the same name in two files keep their own values', async () => {
  const make = (value) => {
    const font = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
    return load(pdfFile({
      1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R] /DR << /Font << /Helv 6 0 R >> >> /DA (/Helv 0 Tf 0 g) >> >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
      3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [5 0 R] >>', 6: font,
      5: `<< /Type /Annot /Subtype /Widget /FT /Tx /T (Name) /V (${value}) /Rect [10 10 90 30] /P 3 0 R >>`,
    }));
  };
  const [one, two] = [await make('Ada'), await make('Lin')];
  const { form, report } = await assemble([...entries(one, [1]), ...entries(two, [1])]);
  assert.deepEqual(form, { Name: 'Ada', Name_2: 'Lin' });
  assert.equal(report.renamed, 1);
  assert.deepEqual((await assemble(entries(one, [1, 1]))).form, { Name: 'Ada', Name_2: 'Ada' });
});

test('LK-123 buttons keep acting on fields that came along, and a signature is taken out with a note', async () => {
  const source = await load(pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R 6 0 R 7 0 R 8 0 R] /SigFlags 3 /CO [6 0 R 5 0 R] >> >>', 2: '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] /MediaBox [0 0 200 200] >>',
    3: '<< /Type /Page /Parent 2 0 R /Annots [5 0 R 7 0 R 8 0 R] >>', 4: '<< /Type /Page /Parent 2 0 R /Annots [6 0 R] >>',
    5: '<< /Subtype /Widget /FT /Tx /T (Here) /V (one) /Rect [0 0 9 9] /P 3 0 R >>', 6: '<< /Subtype /Widget /FT /Tx /T (There) /V (two) /Rect [0 0 9 9] /P 4 0 R >>',
    7: '<< /Subtype /Widget /FT /Btn /Ff 65536 /T (Clear) /Rect [0 0 9 9] /P 3 0 R /A << /S /ResetForm /Fields [5 0 R 6 0 R] /Next << /S /GoTo /D [4 0 R /Fit] /Next << /S /URI /URI (https://example.test/) >> >> >> >>',
    8: '<< /Subtype /Widget /FT /Sig /T (Approval) /V 9 0 R /Rect [0 0 9 9] /P 3 0 R >>', 9: '<< /Type /Sig /Contents (SIGNATUREBYTES) >>',
  }));
  const { form, text, report, document } = await assemble(entries(source, [1]));
  assert.deepEqual(form, { Here: 'one', Clear: '', Approval: '' });
  assert.ok(!text.includes('SIGNATUREBYTES') && !text.includes('SigFlags'));
  assert.match(assemblyNote(report), /1 digital signature was removed, because a signature is valid only for the original file\./);
  const read = (dict, key) => dict.lookup(PDFName.of(key));
  const fields = read(read(document.catalog, 'AcroForm'), 'Fields');
  const reset = read(fields.lookup(1), 'A');
  assert.deepEqual(read(reset, 'Fields').asArray(), [fields.get(0)]);
  assert.equal(read(read(reset, 'Next'), 'S').decodeText(), 'URI');
  assert.deepEqual(read(read(document.catalog, 'AcroForm'), 'CO').asArray(), [fields.get(0)]);
});

test('LK-079 fonts and pictures that pages share are stored once', async () => {
  const bytes = manualPdf(40);
  const { pictures, document } = await assemble(entries(await load(bytes), everyNumber(40)));
  assert.equal(pictures, 1);
  assert.ok((await document.save()).length < bytes.length);
});

test('LK-123 200 pages: every page, field, link and bookmark is in place', async () => {
  const pages = Array.from({ length: 200 }, (_, i) => 200 - i);
  const { form, bookmarks, links, loose } = await assemble(entries(await load(manualPdf(200)), pages));
  assert.equal(Object.keys(form).length, 201);
  assert.equal(bookmarks.length, 200);
  assert.equal(links[199].length, 199);
  assert.equal(links[199][0], 199);
  assert.equal(loose, 0);
});

test('LK-011 LK-015 LK-123 a document is read once, however many pages are copied and parts are made', async () => {
  const counted = async (pages) => {
    const document = await load(manualPdf(pages)), { context } = document, { lookup } = context;
    const counter = { document, reads: 0 };
    context.lookup = function count(...values) { counter.reads++; return lookup.apply(this, values); };
    return counter;
  };
  const reads = async (counter, work) => { const before = counter.reads; await work(); return counter.reads - before; };
  // Twice the pages: twice the work, not four times as much.
  const [short, long] = [await counted(40), await counted(80)];
  const [one, two] = [await reads(short, () => assemblePdf(entries(short.document, everyNumber(40)))), await reads(long, () => assemblePdf(entries(long.document, everyNumber(80))))];
  assert.ok(two < one * 2.5, `${one} reads for 40 pages, ${two} for 80`);
  // One page of a long document takes no more work than one of a short document.
  const part = async (counter) => {
    const source = await pdfSource(counter.document);
    await assemblePdf([{ document: source, index: 1 }], { part: true });
    return reads(counter, () => assemblePdf([{ document: source, index: 5 }], { part: true }));
  };
  const [few, many] = [await part(await counted(20)), await part(await counted(200))];
  assert.ok(many < few * 1.5, `${few} reads for a page of 20, ${many} for a page of 200`);
});

test('LK-123 fields without a box go with the whole document only', async () => {
  const source = await load(pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R 6 0 R] >> >>', 2: '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] /MediaBox [0 0 200 200] >>', 3: '<< /Type /Page /Parent 2 0 R /Annots [7 0 R] >>', 4: '<< /Type /Page /Parent 2 0 R /Annots [8 0 R] >>',
    5: '<< /T (Top) /Kids [7 0 R 8 0 R 9 0 R] >>', 6: '<< /T (Unseen) /FT /Tx /V (KEPTVALUE) >>', 9: '<< /T (Third) /FT /Tx /V (THIRDVALUE) /Parent 5 0 R >>',
    ...Object.fromEntries([['First', 3], ['Second', 4]].map(([name, page], i) => [7 + i, `<< /Subtype /Widget /FT /Tx /T (${name}) /V (${name}) /Rect [0 0 9 9] /Parent 5 0 R /P ${page} 0 R >>`])),
  }));
  assert.deepEqual((await assemble(entries(source, [2, 1]))).form, { 'Top.First': 'First', 'Top.Second': 'Second', 'Top.Third': 'THIRDVALUE', Unseen: 'KEPTVALUE' });
  assert.deepEqual((await assemble(entries(source, [2]))).form, { 'Top.Second': 'Second' });
  assert.deepEqual((await assemble(entries(source, [1, 2, 1]))).form, { 'Top.First': 'First', 'Top.Second': 'Second', 'Top.Third': 'THIRDVALUE', Unseen: 'KEPTVALUE', 'Top_2.First': 'First' });
});

test('LK-124 LK-076 LK-218 pageView agrees with pdf.js for every rotation, crop box, origin and unit', async () => {
  const bytes = viewsPdf();
  const document = await load(bytes), shown = await viewer(bytes);
  for (const [i, kind] of viewKinds.entries()) {
    const view = pageView(document.getPage(i));
    const viewport = (await shown.getPage(i + 1)).getViewport({ scale: 1 });
    near([view.width, view.height], [viewport.width, viewport.height], kind);
    for (const [x, y] of [[0, 0], [400, 300], [30, 250]]) {
      near(view.toFile(x, y), viewport.convertToPdfPoint(x, y), kind);
      near(view.toView(...view.toFile(x, y)), [x, y], kind);
    }
  }
});

test('LK-124 LK-397 text is drawn upright at the same visible place on every page', async () => {
  const document = await load(viewsPdf({ blank: true }));
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (const page of document.getPages()) await drawOnView(page, ({ height }) => page.drawText('Mark', { x: 50, y: height - 40, size: 12, font }));
  const bytes = await document.save();
  for (const [i, kind] of viewKinds.entries()) near((await shownText(bytes, i + 1)).Mark, [50, 40, 0], kind);
});

test('LK-124 LK-081 a crop area maps to the matching box in the file', async () => {
  const document = await load(viewsPdf());
  for (const [i, kind] of viewKinds.entries()) {
    const page = document.getPage(i);
    const { x, y, width, height } = pageView(page).areaToFile({ x: 40, y: 30, width: 200, height: 90 });
    page.setCropBox(x, y, width, height);
    near([pageView(page).width, pageView(page).height], [200, 90], kind);
  }
  const bytes = await document.save();
  for (const [i, kind] of viewKinds.entries()) near((await shownText(bytes, i + 1))['Upright heading'], [0, 20, 0], kind);
});

test('LK-127 LK-128 placed pages are upright, cut to the visible part and show their form values', async () => {
  const views = await load(viewsPdf());
  const sheet = (document, index) => ({ size: [600, 500], place: [{ document, index, scale: 0.5, x: 100, y: 200 }] });
  const { document } = await assemblePdf(viewKinds.map((_, index) => sheet(views, index)));
  const bytes = await document.save();
  for (const [i, kind] of viewKinds.entries()) near((await shownText(bytes, i + 1))['Upright heading'], [120, 175, 0], kind);
  const manual = await load(manualPdf(3));
  const { text, form, report, links } = await assemble([sheet(manual, 1), sheet(manual, 0)]);
  assert.ok(text.includes('OWNVALUE 1') && text.includes('OWNVALUE 2') && text.includes('SHAREDVALUE'));
  assert.ok(!text.includes('OWNVALUE 3') && !text.includes('SECRET PAGE 3'));
  assert.deepEqual(form, {});
  assert.deepEqual(links, [[2], [1]]);
  assert.match(assemblyNote(report), /Form fields are now part of the page/);
});

test('LK-128 comments are drawn at their place on a sheet, hidden ones are not, and missing ones are reported', async () => {
  const look = (word) => ['<< /Type /XObject /Subtype /Form /BBox [0 0 50 20] /Resources << /Font << /F1 4 0 R >> >> >>', `BT /F1 10 Tf 5 5 Td (${word}) Tj ET`];
  const source = await load(pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /CropBox [50 50 250 350] /Rotate 90 /Resources << >> /Annots [5 0 R 6 0 R 7 0 R] >>',
    4: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    // The first one is shown at twice its size.
    5: '<< /Type /Annot /Subtype /FreeText /F 4 /Rect [100 100 200 140] /AP << /N 8 0 R >> >>', 6: '<< /Type /Annot /Subtype /FreeText /F 2 /Rect [100 200 150 220] /AP << /N 9 0 R >> >>',
    7: '<< /Type /Annot /Subtype /Text /Rect [10 10 30 30] /Contents (note) >>', 8: look('REMARK'), 9: look('HIDDENNOTE'),
  }));
  const view = pageView(source.getPage(0));
  const { document, report } = await assemblePdf([{ size: [500, 500], place: [{ document: source, index: 0, scale: 0.5, x: 20, y: 30 }] }]);
  const bytes = await document.save();
  const [x, y] = view.toView(110, 110);
  near((await shownText(bytes, 1)).REMARK, [20 + x / 2, 500 - 30 - view.height / 2 + y / 2, 90], 'comment');
  assert.ok(!(await readPdf(bytes)).text.includes('HIDDENNOTE'));
  assert.match(assemblyNote(report), /1 annotation could not be drawn and is missing\./);
});

// The words that pdf.js finds on a page. pdf-lib writes text as hexadecimal numbers, so searching the file does not do.
const wordsOn = async (bytes, number = 1) => (await (await (await viewer(bytes)).getPage(number)).getTextContent()).items.map((item) => item.str).join(' ').replace(/\s+/g, ' ');
const placed = (document, ...pages) => assemblePdf(pages.map((page) => ({ size: [400, 300], place: [{ document, index: page - 1 }] })));

test('LK-128 a form that asks readers to draw its values keeps them on a sheet and when it is flattened', async () => {
  const flat = await load(answersPdf());
  const flatReport = await flattenForm(flat);
  await removeUnused(flat);
  const sheet = await placed(await load(answersPdf()), 1, 2);
  for (const [document, report] of [[flat, flatReport], [sheet.document, sheet.report]]) {
    const bytes = await document.save(), shown = await wordsOn(bytes);
    for (const word of ['Page text', ...answersShown, '*************']) assert.ok(shown.includes(word), `${word} is missing: ${shown}`);
    for (const word of answersKept) assert.ok(!shown.includes(word), `${word} is shown`);
    assert.ok((await wordsOn(bytes, 2)).includes('INHERITED'));
    const { form, text, loose } = await readPdf(bytes);
    assert.deepEqual([form, loose], [{}, 0]);
    assert.ok(!text.includes('AcroForm') && !/HIDDENVALUE|PASSWORDVALUE/.test(text), 'values of the form are still in the file');
    assert.deepEqual([report.lost, report.older], [0, 0]);
    // The value of a right-aligned field ends at the right edge of its box.
    const [x, y] = (await shownText(bytes, 1)).INHERITED;
    assert.ok(x > 100 && x < 180 && y > 160 && y < 176, `${x}, ${y}`);
  }
  assert.equal(assemblyNote(flatReport), '');
});

test('LK-128 without that request only boxes that show nothing are drawn', async () => {
  const bytes = await (await placed(await load(answersPdf({ ask: false })), 1)).document.save(), shown = await wordsOn(bytes);
  for (const word of ['OUTDATED', 'WRITTEN', 'UNDRAWN', 'TICKED', 'Chosen name', 'INHERITED']) assert.ok(shown.includes(word), word);
  for (const word of ['CURRENT', 'HIDDENVALUE', 'PASSWORDVALUE', 'BLANKONPURPOSE']) assert.ok(!shown.includes(word), word);
});

test('LK-128 a tick is drawn even if the file has no drawing for it', async () => {
  const document = await load(answersPdf());
  assert.equal((await drawFormValues(document, [0])).ticked, 2);
  const box = document.context.lookup(document.getPage(0).node.Annots().get(4));
  const { contents } = (await load(await document.save())).context.lookup(box.lookup(PDFName.of('AP')).lookup(PDFName.of('N')).get(PDFName.of('Yes')));
  assert.ok(contents.length > 0);
  assert.equal((await drawFormValues(document, [0])).ticked, 0);
});

test('LK-128 values that cannot be drawn are counted, and an older drawing stays', async (t) => {
  // The border colour counts to 255 instead of 1, which pdf-lib refuses to draw.
  const field = (n, look) => `<< /Type /Annot /Subtype /Widget /FT /Tx /T (F${n}) /V (Luca) /MK << /BC [255 0 0] >> /Rect [10 ${n * 10} 90 ${n * 10 + 9}] /P 3 0 R ${look} >>`;
  const make = () => load(pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R 6 0 R 7 0 R] /NeedAppearances true >> >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [5 0 R 6 0 R 7 0 R] >>', 4: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    5: field(5, '/AP << /N 8 0 R >>'), 6: field(6, ''), 7: field(7, '/AP << /N 9 0 R >>'), 8: ['<< /Subtype /Form /BBox [0 0 80 9] >>', '/Tx BMC EMC'],
    9: ['<< /Subtype /Form /BBox [0 0 80 9] /Resources << /Font << /F 4 0 R >> >> >>', 'BT /F 8 Tf (EARLIER) Tj ET'],
  }));
  // Without the server that has the fonts nobody knows yet whether a value can be drawn, so there is no file with a gap.
  await assert.rejects(make().then(flattenForm), /^Error: A font for this PDF could not be loaded\. Check that the LocalKit server is running/);
  t.mock.method(fontFiles.regular, 'latin', async () => ({ default: 'data:;base64,' + readFileSync(new URL('../../node_modules/@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff', import.meta.url), 'base64') }));
  const flat = await make();
  for (const [document, report] of [[flat, await flattenForm(flat)], Object.values(await placed(await make(), 1))]) {
    assert.deepEqual([report.lost, report.older], [2, 1]);
    assert.match(assemblyNote(report), /2 form values could not be drawn and are missing\. 1 form value could not be drawn anew, so the page may show an older one\. .*print the form to a PDF file/);
    assert.match(await wordsOn(await document.save()), /EARLIER/);
  }
  const target = await load(viewsPdf());
  const stamp = await embedView(target, await make(), 0);
  assert.match(assemblyNote(stamp.report), /^2 form values could not be drawn/);
});

test('LK-128 a drawing that shows the current value stays, and others get the font of their field', async () => {
  const source = await load(formattedPdf());
  assert.deepEqual(await drawFormValues(source, [0]), { lost: 0, older: 0, unformatted: 1, ticked: 0 });
  const read = (dict, ...keys) => keys.reduce((found, key) => found.lookup(PDFName.of(key)), dict);
  const fonts = Object.fromEntries((await load(await source.save())).getPage(0).node.Annots().asArray().map((ref) => source.context.lookup(ref))
    .map((box) => [read(box, 'T').decodeText(), read(read(box, 'AP', 'N').dict, 'Resources', 'Font').values().map((font) => read(source.context.lookup(font), 'BaseFont').decodeText()).join()]));
  const unchanged = fonts.same;
  assert.equal(unchanged.split(',').length, 5);
  assert.deepEqual(fonts, { same: unchanged, changed: 'Times-Roman', blank: 'Courier-Bold', amount: unchanged, date: unchanged, total: 'Times-BoldItalic', utf8: 'Helvetica' });
  const flat = await load(formattedPdf());
  for (const [document, report] of [[flat, await flattenForm(flat)], Object.values(await placed(await load(formattedPdf()), 1))]) {
    const shown = await wordsOn(await document.save());
    for (const word of formattedShown) assert.ok(shown.includes(word), `${word} is missing: ${shown}`);
    for (const word of ['Older text', '$0.00', '2024-06-23', '\xc3', '\xef']) assert.ok(!shown.includes(word), `${word} is shown: ${shown}`);
    assert.match(assemblyNote(report), /1 form value may be shown without its number or date format\. .*print the form to a PDF file/);
  }
});

test('a value whose letter size is left open is drawn as wide as it was measured, with letters such as A and V too', async () => {
  const value = 'AVAVAVAV WAWAWA To To Ty Ty AVAVAVAV WAWAWA To To Ty Ty AVAVAVAV W.', across = 420;
  const document = await load(pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] /DA (/Helv 0 Tf 0 g) >> >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>', 3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 200] /Annots [4 0 R] >>',
    4: `<< /Type /Annot /Subtype /Widget /FT /Tx /T (F) /V (${value}) /F 4 /Rect [40 40 ${40 + across} 64] /P 3 0 R >>`,
  }));
  await drawFormValues(document, [0]);
  const box = document.getPage(0).node.Annots().lookup(0), size = Number(Buffer.from(box.lookup(PDFName.of('AP')).lookup(PDFName.of('N')).getUnencodedContents()).toString('latin1').match(/ ([\d.]+) Tf/)[1]);
  const plain = await document.embedFont('Helvetica'), drawn = [...value].reduce((sum, char) => sum + plain.widthOfTextAtSize(char, size), 0);
  assert.ok(size >= 9 && drawn < across, `${size} points: ${drawn} of ${across}`);
  assert.ok(drawn * (size + 1) / size > across - 6, 'smaller than it has to be');
});

test('LK-128 a drawing that cannot be unpacked is replaced and does not stop the other fields', async () => {
  const field = (n, look) => `<< /Type /Annot /Subtype /Widget /FT /Tx /T (F${n}) /V (ANSWER${n}) /F 4 /Rect [10 ${n * 30} 190 ${n * 30 + 20}] /P 3 0 R /AP << /N ${look} 0 R >> >>`;
  const document = await load(pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R 6 0 R] /NeedAppearances true >> >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>', 3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [5 0 R 6 0 R] >>',
    5: field(1, 7), 6: field(2, 8), 7: ['<< /Subtype /Form /BBox [0 0 180 20] /Filter /FlateDecode >>', 'not packed at all'], 8: ['<< /Subtype /Form /BBox [0 0 180 20] >>', '/Tx BMC EMC'],
  }));
  assert.equal(assemblyNote(await flattenForm(document)), '');
  assert.match(await wordsOn(await document.save()), /ANSWER1 ANSWER2/);
});

test('LK-128 a formatted drawing stays only if it can be the current value', async () => {
  const stays = async (shown, value) => {
    const document = await load(pdfFile({
      1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] /NeedAppearances true >> >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>', 3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R] >>',
      4: `<< /Subtype /Widget /FT /Tx /T (F) /V (${value}) /Rect [0 0 90 20] /P 3 0 R /AP << /N 5 0 R >> /AA << /F << /S /JavaScript /JS (x) >> >> >>`, 5: ['<< /Subtype /Form /BBox [0 0 90 20] >>', `BT (${shown.replace(/[()]/g, '\\$&')}) Tj ET`],
    }));
    return (await drawFormValues(document, [0])).unformatted === 0;
  };
  for (const [shown, value] of [
    ['$1,234.50', '1234.5'], ['1.234,50 \x80', '1234.5'], ['1 234,50', '1234,5'], ['1,235', '1234.6'], ['(5.00)', '-5'], ['25%', '0.25'], ['Fr. 12.50', '12.5'], ['.50', '0.5'],
    ['(555) 123-4567', '5551234567'], ['23.06.2024', '23 June 2024'], ['Sunday, June 23, 2024', '2024-06-23'],
  ]) assert.equal(await stays(shown, value), true, `${shown} for ${value}`);
  for (const [shown, value] of [
    ['$0.00', '1234.5'], ['1.00', '100'], ['-5', '5'], ['5.10', '10.5'], ['23 May 2024', '2024-06-23'], ['(555) 123-4568', '5551234567'], ['June', '2024-06-23'],
  ]) assert.equal(await stays(shown, value), false, `${shown} for ${value}`);
});

test('LK-622 document information is read as UTF-8 if it is marked so', async () => {
  assert.deepEqual(documentInfo(await load(formattedPdf())), { Title: 'J\xfcrgen', Author: '\xd6zil', Subject: '', Keywords: '' });
  assert.equal(documentInfo(await load(manualPdf(1))).Title, 'Manual with Umlaut \xfc');
  assert.equal(documentInfo(await load(viewsPdf())).Title, '');
});

test('LK-128 fields on the other pages stay as they are, and the note speaks only of the changed pages', async () => {
  const source = await load(answersPdf());
  const { document, report } = await assemblePdf([{ size: [400, 300], place: [{ document: source, index: 0 }] }, { document: source, index: 1 }]);
  const bytes = await document.save(), { form, document: made } = await readPdf(bytes);
  assert.deepEqual(form, { shared: 'INHERITED' });
  assert.match(assemblyNote(report), /^Form fields on the changed pages can no longer be filled in\.$/);
  const field = made.catalog.lookup(PDFName.of('AcroForm')).lookup(PDFName.of('Fields')).lookup(0);
  assert.equal(field.get(PDFName.of('DA')), undefined, 'the field got another font');
  assert.match(assemblyNote((await placed(await load(answersPdf()), 1, 2)).report), /^Form fields are now part of the page and can no longer be filled in\.$/);
});

test('LK-128 a tick in a damaged box is counted and does not stop the other fields', async () => {
  // The border colour of the first box counts to 255 instead of 1, which pdf-lib refuses to draw.
  const document = await load(pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 5 0 R] /NeedAppearances true >> >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R 5 0 R] >>', 4: '<< /Type /Annot /Subtype /Widget /FT /Btn /T (Tick) /V /Yes /AS /Yes /MK << /BC [255 0 0] >> /Rect [10 10 30 30] /P 3 0 R >>',
    5: '<< /Type /Annot /Subtype /Widget /FT /Tx /T (Name) /V (ANSWER) /Rect [10 50 90 70] /P 3 0 R >>',
  }));
  const report = await flattenForm(document);
  assert.match(assemblyNote(report), /^1 form value could not be drawn and is missing\./);
  assert.match(await wordsOn(await document.save()), /ANSWER/);
});

test('LK-474 a signature box without a signature does not stop flattening', async () => {
  const document = await load(pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 5 0 R] /DA (/Helv 10 Tf 0 g) >> >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R 5 0 R] >>', 4: '<< /Type /Annot /Subtype /Widget /FT /Sig /T (Signature) /Rect [10 10 90 30] /P 3 0 R >>',
    5: '<< /Type /Annot /Subtype /Widget /FT /Tx /T (Name) /V (ANSWER) /Rect [10 50 90 70] /P 3 0 R >>',
  }));
  assert.equal(assemblyNote(await flattenForm(document)), '');
  assert.match(await wordsOn(await document.save()), /ANSWER/);
});

test('LK-128 a flattened field lies where its box is, also on a turned page and with a drawing of another size', async () => {
  const document = await load(pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R] >> /StructTreeRoot 7 0 R >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Rotate 90 /Annots [5 0 R 8 0 R] >>', 4: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    5: '<< /Type /Annot /Subtype /Widget /FT /Tx /T (Name) /V (REMARK) /F 4 /P 3 0 R /Rect [100 100 120 200] /AP << /N 6 0 R >> >>',
    // Drawn twice as large as the box and turned with the page.
    6: ['<< /Subtype /Form /BBox [0 0 200 40] /Matrix [0 1 -1 0 40 0] /Resources << /Font << /F 4 0 R >> >> >>', 'BT /F 20 Tf 10 10 Td (REMARK) Tj ET'],
    7: '<< /Type /StructTreeRoot /K << /Type /StructElem /S /Form /P 7 0 R /K << /Type /OBJR /Obj 5 0 R /Pg 3 0 R >> >> >>',
    8: '<< /Type /Annot /Subtype /Link /Rect [0 0 9 9] /A << /S /URI /URI (https://example.test/) >> >>',
  }));
  await flattenForm(document);
  await removeUnused(document);
  const bytes = await document.save();
  near((await shownText(bytes, 1)).REMARK, [105, 115, 0], 'field');
  const { text, links, document: made } = await readPdf(bytes);
  assert.deepEqual(links, [['https://example.test/']]);
  assert.equal(made.getPage(0).node.Annots().size(), 1);
  assert.ok(!text.includes('Widget'));
});

test('LK-124 a page of another file is drawn as the reader sees it', async () => {
  const views = await load(viewsPdf());
  const target = await load(viewsPdf({ blank: true }));
  for (const [i, page] of target.getPages().entries()) {
    const stamp = await embedView(target, views, i);
    await drawOnView(page, ({ width, height }) => stamp.draw(page, { width, height }));
  }
  const bytes = await target.save();
  assert.equal((await readPdf(bytes)).loose, 0);
  for (const [i, kind] of viewKinds.entries()) near((await shownText(bytes, i + 1))['Upright heading'], [40, 50, 0], kind);
});

test('LK-211 LK-623 scripts and automatic actions are gone from the file, other actions stay', async () => {
  const before = await readPdf(scriptsPdf());
  const { document } = before;
  const removed = await removeScripts(document);
  const after = await readPdf(await document.save());
  assert.ok((before.text.match(/[A-Z]+SCRIPT/g) || []).length > 8);
  assert.deepEqual(after.text.match(/[A-Z]+SCRIPT/g), null);
  for (const word of ['setup-program.exe', 'JavaScript', 'SubmitForm']) assert.ok(!after.text.includes(word), word);
  assert.ok(after.text.includes('https://example.test/'));
  assert.ok(removed.scripts > 5 && removed.programs === 1 && removed.submissions === 1, JSON.stringify(removed));
  // A font resource named /AA and a picture named /A only look like actions.
  const resources = document.getPage(0).node.Resources();
  assert.ok(resources.lookup(PDFName.of('Font')).has(PDFName.of('AA')));
  assert.ok(resources.lookup(PDFName.of('XObject')).has(PDFName.of('A')));
});

test('LK-211 the kind alone makes an action, whatever else it says, and automatic lists always go', async () => {
  const { document, text } = await readPdf(oddActionsPdf());
  assert.equal(new Set(text.match(/[A-Z]+SCRIPT/g)).size, 7);
  const removed = await removeScripts(document);
  const after = await readPdf(await document.save());
  assert.deepEqual(after.text.match(/[A-Z]+SCRIPT|setup-program|JavaScript/g), null);
  assert.ok(removed.scripts === 7 && removed.programs === 1 && removed.automatic >= 4, JSON.stringify(removed));
  for (const [, object] of after.document.context.enumerateIndirectObjects()) assert.ok(!object.has?.(PDFName.of('AA')), String(object));
  assert.deepEqual(after.links[0].slice(2, 4), ['', 'https://example.test/keep']);
  for (const kept of ['https://example.test/after', 'TAGONE', 'TAGTWO', 'Layout', 'PROFILE']) assert.ok(after.text.includes(kept), kept);
  // Tags, a colour space and a role keep their entries.
  const tags = after.document.catalog.lookup(PDFName.of('StructTreeRoot'));
  assert.deepEqual([tags.lookup(PDFName.of('K')).size(), tags.lookup(PDFName.of('RoleMap')).get(PDFName.of('AA'))], [2, PDFName.of('P')]);
  assert.equal(after.document.getPage(0).node.Resources().lookup(PDFName.of('ColorSpace')).lookup(PDFName.of('A')).size(), 4);
});

test('LK-623 attached files are removed with their contents', async () => {
  const { document, text } = await readPdf(scriptsPdf());
  assert.ok(text.includes('INVOICE CONTENT') && text.includes('PINNED CONTENT'));
  assert.equal(await removeAttachments(document), 2);
  assert.ok(!/INVOICE CONTENT|PINNED CONTENT|EmbeddedFile|FileAttachment/.test((await readPdf(await document.save())).text));
});

test('LK-014 LK-622 metadata of the document, its pages and pictures is gone from the file', async () => {
  const all = /DOCUMENTAUTHOR|PAGEAUTHOR|PICTUREAUTHOR|INFOAUTHOR|COMPANYFIELD|PRIVATEAUTHOR|ORPHANAUTHOR/g;
  for (const type of [undefined, '/Type /Metadata', '/Subtype /XML', '']) {
    const { document, text } = await readPdf(metadataPdf(type));
    assert.equal(new Set(text.match(all)).size, 7);
    await removeMetadata(document);
    const after = await readPdf(await document.save());
    assert.deepEqual(after.text.match(all), null, type);
    assert.ok(document.getPage(0).node.Resources().lookup(PDFName.of('Font')).has(PDFName.of('Metadata')), 'a font called Metadata must stay');
  }
  const second = (await readPdf(metadataPdf())).document;
  await removeMetadata(second, { info: false });
  assert.equal(second.getAuthor(), 'INFOAUTHOR');
  assert.ok(!(await readPdf(await second.save())).text.includes('PICTUREAUTHOR'));
});

test('removeUnused deletes only what nothing refers to', async () => {
  const document = await load(manualPdf(3));
  const before = document.context.enumerateIndirectObjects().length;
  assert.equal(await removeUnused(document), 0);
  document.context.register(document.context.obj({ Nobody: 'NEEDS' }));
  assert.equal(await removeUnused(document), 1);
  assert.equal(document.context.enumerateIndirectObjects().length, before);
});

test('damaged and unusual files can still be copied', async () => {
  const bytes = pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R /Outlines 10 0 R /AcroForm << /Fields [20 0 R 99 0 R] >> /Names << /Dests 30 0 R >> /StructTreeRoot 40 0 R /PageLabels << /Nums [0 null] >> /OCProperties null >>',
    2: '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] /Rotate 90 /MediaBox [200 100 0 0] >>',
    // A link stored inside the page, a missing object, a box that the form does not list, and a field that is its own parent.
    3: '<< /Type /Page /Parent 2 0 R /Annots [<< /Type /Annot /Subtype /Link /Rect [0 0 9 9] /Dest [1 /Fit] >> 98 0 R 21 0 R 22 0 R] /Contents [97 0 R] >>',
    4: '<< /Type /Page /Parent 2 0 R /Contents null /Annots null >>',
    10: '<< /First 11 0 R >>', 11: '<< /Title (Loop) /Next 11 0 R /First 11 0 R /Dest (place) >>',
    20: '<< /T (Tree) /FT /Tx /Kids [20 0 R 96 0 R] >>', 21: '<< /Subtype /Widget /FT /Tx /T (Unlisted) /V (value) /Rect [0 0 9 9] >>',
    22: '<< /Subtype /Widget /FT /Tx /T (Selfish) /Parent 22 0 R /Rect [0 0 9 9] >>',
    30: '<< /Kids [30 0 R] /Names [(place) [4 0 R /Fit]] >>', 40: '<< /Type /StructTreeRoot /K 41 0 R >>', 41: '<< /S /Div /P 40 0 R /K [41 0 R 0] /Pg 3 0 R >>',
  });
  const source = await load(bytes);
  const { form, bookmarks, links, document } = await assemble(entries(source, [2, 1]));
  assert.equal(form.Unlisted, 'value');
  assert.deepEqual(bookmarks, [['Loop', 1, []]]);
  assert.deepEqual(links, [[], [1]]);
  near([pageView(document.getPage(0)).width, pageView(document.getPage(0)).height], [100, 200], 'inherited size and rotation');
  document.getPage(0).setRotation(degrees(-90));
  assert.equal(pageView(document.getPage(0)).rotation, 270);
  await assemble([{ size: [100, 100], place: [{ document: source, index: 0 }, { document: source, index: 1 }] }]);
  await assert.rejects(assemblePdf([]), /at least one page/);
  await assert.rejects(assemblePdf(entries(source, [3])), /has 2 pages/);
});
