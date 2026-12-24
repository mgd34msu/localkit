import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { eraseText } from '../../src/shared/pdf-erase.js';
import { damagedError, passwordError, qpdfError, qpdfMessages, withPassword } from '../../src/shared/pdf-open.js';
import {
  attachFiles, attachedFiles, documentInfo, drawOnView, embedView, encryptionOf, freeFileName, openPdf, removeScripts, removeUnused, streamData,
} from '../../src/shared/pdf-pages.js';
import { formattedPdf, numberedPages, pdfFile, textPdf, viewKinds, viewsPdf } from '../verification/pdf-samples.mjs';
import { readPdf } from '../verification/pdf-read.mjs';

// { text: [x, y] } of a page, as pdf.js places the pieces of text.
async function pieces(bytes, number = 1) {
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const page = await (await task.promise).getPage(number), view = page.getViewport({ scale: 1 });
  const found = Object.fromEntries((await page.getTextContent()).items.filter((item) => item.str?.trim()).map((item) => [item.str.trim(), view.convertToViewportPoint(item.transform[4], item.transform[5]).map(Math.round)]));
  await task.destroy();
  return found;
}
async function erase(bytes, area, index = 0, options) {
  const document = await openPdf(new Uint8Array(bytes));
  const result = await eraseText(document, index, area, options);
  await removeUnused(document);
  const saved = await document.save();
  return { ...result, saved, text: (await readPdf(saved)).text, pieces: await pieces(saved, index + 1) };
}
const line = (content, options) => textPdf([{ content, ...options }]);
// Changes the text of a PDF. The places in its table are then wrong, which pdf-lib does not mind.
const patched = (bytes, from, to) => Buffer.from(bytes.toString('latin1').replace(from, to), 'latin1');

test('LK-126 text in an area is taken out, and the rest stays in its place', async () => {
  const made = await erase(line('BT /F 14 Tf 72 700 Td (Heading that stays) Tj 0 -40 Td (Total due 1499 USD to Jane Roe) Tj 0 -40 Td (Last line) Tj ET'), { x: 70, y: 120, width: 300, height: 20 });
  assert.equal(made.letters, 24);
  assert.deepEqual([made.pictures, made.unread, made.notes], [0, 0, 0]);
  assert.doesNotMatch(made.text, /1499|Jane/);
  assert.deepEqual(made.pieces, { 'Heading that stays': [72, 92], 'Last line': [72, 172] });
});

test('LK-126 a part of a line can go', async () => {
  for (const shown of ['(Pay 1499 to me) Tj', '[(Pay 14) 20 (99 to me)] TJ', "0 -0 (Pay 1499 to me) '", '0 0 (Pay 1499 to me) "', '<506179203134393920746F206D65> Tj']) {
    const before = line(`BT /F 20 Tf 100 700 Td 0 TL ${shown.replace("0 -0 (", '(')} ET`);
    const document = await openPdf(new Uint8Array(before)), font = await document.embedFont(StandardFonts.Helvetica);
    const start = 100 + font.widthOfTextAtSize('Pay ', 20), width = font.widthOfTextAtSize('1499', 20), after = start + font.widthOfTextAtSize('1499 ', 20);
    const made = await erase(before, { x: start - 1, y: 75, width: width + 2, height: 20 });
    assert.equal(made.letters, 4, shown);
    assert.doesNotMatch(made.text.replace(/\s/g, ''), /1499|99to|Pay14/, shown);
    const place = Object.entries(made.pieces).find(([text]) => text.endsWith('to me'));
    assert.ok(place, `${shown}: ${JSON.stringify(made.pieces)}`);
    if (place[0] === 'to me') assert.ok(Math.abs(place[1][0] - after) <= 2, `${shown}: the rest moved to ${place[1][0]}, not ${after}`);
  }
});

test('LK-126 the area is meant as the reader sees the page', async () => {
  const kinds = viewKinds.filter((kind) => kind !== 'user unit 2'), bytes = viewsPdf({ kinds });
  for (const [i, kind] of kinds.entries()) {
    const made = await erase(bytes, { x: 35, y: 30, width: 200, height: 25 }, i);
    assert.equal(made.letters, 14, kind);
    assert.equal(Object.keys(made.pieces).includes('Upright heading'), false, kind);
    const missed = await erase(bytes, { x: 35, y: 100, width: 200, height: 25 }, i);
    assert.equal(missed.letters, 0, kind);
    assert.ok(Object.keys(missed.pieces).includes('Upright heading'), kind);
  }
});

test('LK-126 text in nested forms, notes for screen readers and pictures', async () => {
  const more = {
    30: ['<< /Type /XObject /Subtype /Form /BBox [0 0 400 100] /Resources << /Font << /F 4 0 R >> /XObject << /In 31 0 R >> >> >>', 'BT /F 12 Tf 10 50 Td (OUTER) Tj ET /In Do'],
    31: ['<< /Type /XObject /Subtype /Form /BBox [0 0 400 100] /Resources << /Font << /F 4 0 R >> >> >>', 'BT /F 12 Tf 10 20 Td (INNER) Tj ET'],
    32: ['<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray >>', 'x'],
  };
  const extra = '/Resources << /Font << /F 4 0 R >> /XObject << /Fm 30 0 R /Im 32 0 R >> >>';
  const bytes = textPdf([{ content: 'q 1 0 0 1 100 600 cm /Fm Do Q q 1 0 0 1 100 300 cm /Fm Do Q /Span << /ActualText (SPOKEN) >> BDC BT /F 12 Tf 110 500 Td (WRITTEN) Tj ET EMC q 50 0 0 50 100 100 cm /Im Do Q', extra }], { more });
  const inner = await erase(bytes, { x: 100, y: 160, width: 100, height: 15 });
  assert.equal(inner.letters, 5);
  // The same form is drawn a second time below, and there it stays.
  assert.deepEqual(inner.pieces, { OUTER: [110, 442], INNER: [110, 472], WRITTEN: [110, 292] });
  // The changed drawing gets a name that is not taken, also when the page was changed before.
  const twice = await erase(inner.saved, { x: 100, y: 460, width: 100, height: 15 });
  assert.deepEqual([twice.letters, twice.pieces], [5, { OUTER: [110, 442], WRITTEN: [110, 292] }]);
  assert.doesNotMatch(twice.text, /INNER/);
  const read = await erase(bytes, { x: 100, y: 280, width: 100, height: 15 });
  assert.equal(read.letters, 7);
  assert.doesNotMatch(read.text, /SPOKEN|WRITTEN/);
  assert.equal((await erase(bytes, { x: 90, y: 650, width: 40, height: 40 })).pictures, 1);
});

test('LK-126 a trial changes nothing', async () => {
  const bytes = line('BT /F 14 Tf 72 700 Td (SECRET) Tj ET');
  const made = await erase(bytes, { x: 60, y: 70, width: 200, height: 40 }, 0, { try: true });
  assert.equal(made.letters, 6);
  assert.match(made.text, /SECRET/);
});

test('LK-126 inline pictures and odd content do not confuse the reader', async () => {
  const content = 'q 10 0 0 10 300 700 cm BI /W 4 /H 1 /BPC 8 /CS /G ID \xff(\xff( EI Q BT /F 12 Tf 72 700 Td (KEEP \\(me\\)) Tj 0 -50 Td (GO\\040AWAY) Tj ET % (comment';
  const made = await erase(line(content), { x: 60, y: 130, width: 200, height: 20 });
  assert.equal(made.letters, 6);
  assert.deepEqual(Object.keys(made.pieces), ['KEEP (me)']);
});

test('LK-478 QPDF messages become sentences', () => {
  const file = { name: 'bank.pdf' };
  assert.deepEqual(qpdfMessages(['', 'this.program: /input.pdf: invalid password', 'WARNING: /input.pdf (object 5 0, offset 99): expected endobj']), ['invalid password', 'object 5 0, offset 99: expected endobj']);
  assert.equal(qpdfError(file, ['this.program: /input.pdf: invalid password'], true).message, 'The password is not correct for bank.pdf. Check it and try again.');
  assert.match(qpdfError(file, ['this.program: /input.pdf: invalid password'], false).message, /^bank\.pdf needs a password\./);
  assert.match(qpdfError(file, ["this.program: /input.pdf: can't find startxref"], true).message, /^bank\.pdf could not be opened\. It is damaged or not a PDF\. .*startxref$/);
  assert.equal(passwordError(file).password, true);
  assert.equal(damagedError(file).password, undefined);
  // Only errors about the file itself count as a verdict on it.
  for (const error of [passwordError(file), damagedError(file), qpdfError(file, ['unsupported encryption filter'])]) assert.equal(error.unreadable, true);
  assert.equal(passwordError(file).message, 'bank.pdf needs a password. Enter it in the password field, or remove it with Unlock PDF first.');
  assert.equal(qpdfError(file, ['invalid password'], false, { unlock: false }).message, 'bank.pdf needs a password. Enter it in the password field.');
  assert.equal(passwordError(file, '', { field: false }).message, 'bank.pdf needs a password. Remove it with Unlock PDF first.');
});

test('LK-472 one password can be meant for only some of the files', async () => {
  const file = { name: 'a.pdf' }, open = (right) => async (key) => { if (key !== right) throw passwordError(file, key); return 'opened'; };
  assert.equal(await withPassword('other', open('')), 'opened');
  assert.equal(await withPassword('other', open('other')), 'opened');
  await assert.rejects(withPassword('wrong', open('right')), /is not correct/);
  await assert.rejects(withPassword('', open('right')), /needs a password/);
  // Another error of the second try is not covered by the one about the password.
  await assert.rejects(withPassword('wrong', async (key) => { throw key ? passwordError(file, key) : new Error('The part could not be loaded.'); }), /could not be loaded/);
});

test('LK-620 the kind of encryption is read from the file', async () => {
  const { default: create } = await import('@neslinesli93/qpdf-wasm/dist/qpdf.js');
  let lost = false;
  const encrypt = async (...args) => {
    const module = await create({ noInitialRun: true, locateFile: () => fileURLToPath(import.meta.resolve('@neslinesli93/qpdf-wasm/dist/qpdf.wasm')) });
    module.FS.writeFile('/input.pdf', textPdf(numberedPages(2)));
    assert.equal(module.callMain(['--allow-weak-crypto', '--encrypt', '--user-password=open', '--owner-password=o', ...args, ...(args.includes('--') ? [] : ['--']), '/input.pdf', '/output.pdf']), 0);
    const made = Buffer.from(module.FS.readFile('/output.pdf'));
    return encryptionOf(new Uint8Array(lost ? patched(made, /startxref\n\d+/, 'startxref\n7') : made));
  };
  assert.equal(await encryptionOf(new Uint8Array(textPdf(['a']))), null);
  assert.equal(await encrypt('--bits=256'), 'AES-256');
  // Also if the place of the table of objects is wrong, for a trailer of its own and for one stored as a stream.
  lost = true;
  assert.equal(await encryptionOf(new Uint8Array(patched(textPdf(['a']), /startxref\n\d+/, 'startxref\n7'))), null);
  assert.equal(await encrypt('--bits=256'), 'AES-256');
  assert.equal(await encrypt('--bits=256', '--', '--object-streams=generate'), 'AES-256');
  lost = false;
  assert.equal(await encrypt('--bits=128', '--use-aes=y'), 'AES-128');
  assert.equal(await encrypt('--bits=128', '--use-aes=n'), 'RC4, 128 bits');
  assert.equal(await encrypt('--bits=40'), 'RC4, 40 bits');
});

test('LK-217 attached files keep their names, their order and what was there before', async () => {
  const document = await openPdf(new Uint8Array(textPdf(['a'])));
  const data = (text) => new TextEncoder().encode(text);
  assert.deepEqual(await attachFiles(document, [{ name: 'zeta.txt', data: data('z'), type: 'text/plain' }, { name: 'table.yaml', data: data('y') }, { name: 'table.toml', data: data('t') }]), ['zeta.txt', 'table.yaml', 'table.toml']);
  const again = await openPdf(await document.save());
  assert.deepEqual(await attachFiles(again, [{ name: 'Zeta.txt', data: data('2') }, { name: 'odd (name.txt', data: data('o') }, { name: 'отчёт.docx', data: data('r') }]), ['Zeta (2).txt', 'odd (name.txt', 'отчёт.docx']);
  const saved = await again.save(), shown = await attachedFiles(await openPdf(saved.slice()));
  assert.deepEqual(shown.map((item) => [item.name, new TextDecoder().decode(item.data)]).sort(), [['Zeta (2).txt', '2'], ['odd (name.txt', 'o'], ['table.toml', 't'], ['table.yaml', 'y'], ['zeta.txt', 'z'], ['отчёт.docx', 'r']]);
  const names = (await openPdf(saved)).catalog.lookup(PDFName.of('Names')).lookup(PDFName.of('EmbeddedFiles')).lookup(PDFName.of('Names'));
  const keys = names.asArray().filter((_, i) => i % 2 === 0).map((key) => Buffer.from(key.asBytes()).toString('latin1'));
  assert.deepEqual(keys, [...keys].sort());
});

test('LK-619 attachments pinned to a page are found, and one that cannot be read is reported', async () => {
  const note = (name, id) => `<< /Type /Annot /Subtype /FileAttachment /Rect [1 1 9 9] /FS << /Type /Filespec /F (${name}) /UF (${name}) /EF << /F ${id} 0 R >> >> >>`;
  const found = await attachedFiles(await openPdf(new Uint8Array(textPdf([{ text: 'a', extra: '/Annots [30 0 R 32 0 R]' }], {
    more: { 30: note('clip.txt', 31), 31: ['<< /Type /EmbeddedFile >>', 'pinned'], 32: note('lost.txt', 77), 33: ['<< /Type /EmbeddedFile >>', 'listed'] },
    catalog: '/Names << /EmbeddedFiles << /Names [(a) << /Type /Filespec /F (list.txt) /EF << /F 33 0 R >> >>] >> >>',
  }))));
  assert.deepEqual(found.map(({ name, data }) => [name, data && new TextDecoder().decode(data)]).sort(), [['clip.txt', 'pinned'], ['list.txt', 'listed'], ['lost.txt', null]]);
});

test('LK-619 names of downloads do not repeat', () => {
  const taken = new Set();
  assert.deepEqual(['a.txt', 'A.txt', 'a.txt', 'b', 'b', '.env', '.env'].map((name) => freeFileName(name, taken)), ['a.txt', 'A (2).txt', 'a (3).txt', 'b', 'b (2)', '.env', '.env (2)']);
});

test('LK-630 streams with predictors are read, damaged ones are refused', async () => {
  const rows = Buffer.from([2, 1, 2, 3, 2, 1, 1, 1]);
  const document = await openPdf(new Uint8Array(textPdf(['a'], { more: {
    30: ['<< /Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 3 >> >>', deflateSync(rows).toString('latin1')], 31: ['<< /Filter /FlateDecode >>', 'not compressed'],
  } })));
  const stream = (number) => document.context.enumerateIndirectObjects().find(([ref]) => ref.objectNumber === number)[1];
  assert.deepEqual([...await streamData(document, stream(30))], [1, 2, 3, 2, 3, 4]);
  await assert.rejects(async () => streamData(document, stream(31)));
});

test('LK-630 a filter without bytes holds nothing, short filter names are known, and damage gets a plain message', async () => {
  const packed = deflateSync('packed text').toString('latin1'), pages = [['/Filter /FlateDecode', ''], ['/Filter /FlateDecode', '\n'], ['/Filter [/ASCII85Decode /FlateDecode] /DecodeParms [null << /Predictor 12 >>]', '~>'], ['/Filter /LZWDecode', ''],
    ['/Filter /Fl', packed], ['/Filter [/AHx /Fl]', Buffer.from(packed, 'latin1').toString('hex') + '>'], ['', 'plain'], ['/Filter /FlateDecode', 'not compressed'], ['/Filter /Unknown', 'x']];
  const document = await openPdf(new Uint8Array(textPdf(['a'], { more: Object.fromEntries(pages.map(([entries, content], i) => [30 + i, [`<< ${entries} >>`, content]])) })));
  const read = async (number) => new TextDecoder().decode(await streamData(document, document.context.enumerateIndirectObjects().find(([ref]) => ref.objectNumber === number)[1]));
  const found = [];
  for (let i = 0; i < 7; i++) found.push(await read(30 + i));
  assert.deepEqual(found, ['', '', '', '', 'packed text', 'packed text', 'plain']);
  for (const number of [37, 38]) await assert.rejects(read(number), { message: 'A damaged part of this PDF cannot be read. Validate PDF can tell more.' });
});

test('LK-126 and LK-630 an empty part of the contents does not keep a page from being changed or placed', async () => {
  const odd = (empty) => new Uint8Array(patched(textPdf([{ content: 'BT /F 14 Tf 72 700 Td (Total due 1499 USD) Tj ET' }], { more: { 6: ['<< /Filter /FlateDecode >>', empty] } }), '/Contents 101 0 R', '/Contents [101 0 R 6 0 R]'));
  const made = await erase(odd(''), { x: 70, y: 75, width: 220, height: 22 });
  assert.deepEqual([made.unread, made.letters], [0, 15]);
  assert.doesNotMatch(made.text, /1499/);
  const target = await PDFDocument.create(), { draw } = await embedView(target, await openPdf(odd('')), 0);
  draw(target.addPage([612, 792]));
  assert.match((await readPdf(await target.save())).text, /Total due 1499 USD/);
  await assert.rejects(async () => embedView(await PDFDocument.create(), await openPdf(odd('broken')), 0), /^Error: A damaged part of this PDF cannot be read\./);
});

test('Names escaped with small letters stay the same names (found while fixing LK-472)', async () => {
  const bytes = pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /#4aavaScript /JS (HIDDENSCRIPT) >> >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F#c4 4 0 R >> >> /Contents 5 0 R >>', 4: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', 5: ['<< >>', 'BT /F#c4 12 Tf 20 200 Td (HEXFONT) Tj ET'],
  });
  const document = await openPdf(new Uint8Array(bytes));
  await drawOnView(document.getPage(0), () => {});
  assert.match(Buffer.from(await document.save({ useObjectStreams: false })).toString('latin1'), /\/F#C4 /i);
  await removeScripts(document);
  await removeUnused(document);
  assert.doesNotMatch((await readPdf(await document.save())).text, /HIDDENSCRIPT/);
});

test('Producer and creator are read like title and author, with the UTF-8 mark', async () => {
  const info = documentInfo(await openPdf(new Uint8Array(formattedPdf())), ['Title', 'Author', 'Producer']);
  assert.deepEqual(Object.keys(info), ['Title', 'Author', 'Producer']);
  const utf8 = Buffer.from('\ufeffJürgen').toString('latin1');
  const document = await openPdf(new Uint8Array(pdfFile({ 1: '<< /Type /Catalog /Pages 2 0 R >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>', 3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 9 9] >>', 4: `<< /Creator (${utf8}) >>` }, '/Root 1 0 R /Info 4 0 R')));
  assert.equal(documentInfo(document, ['Creator']).Creator, 'Jürgen');
});
