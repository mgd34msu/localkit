import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { PDFDocument } from 'pdf-lib';
import zxing from '@zxing/library';
import Papa from 'papaparse';
import { insidePaper, near, sameBytes } from './compare.mjs';
import { readEntries, imageDimensions } from './images.mjs';
import { decryptFixture } from './on-screen.mjs';
import { toolCommand } from './fixtures.mjs';

// Older versions of Node.js cannot import these by name.
const { BinaryBitmap, DecodeHintType, HybridBinarizer, MultiFormatReader, RGBLuminanceSource } = zxing;
export const { BarcodeFormat } = zxing;
const { Code128Reader, EAN13Reader } = zxing;

export const downloadInputs = {
  'csv-delimiter-converter': { target: 'Pipe' },
  'pdf-page-numbers': { start: 101 },
  'pdf-add-date': { date: '2024-06-23' },
  'pdf-annotate': { label: 'Visible annotation' },
  'pdf-editor': { label: 'Edited label' },
};

const docSpecs = {
  'bill-generator': ['Bill'],
  'credit-note': ['Credit note'],
  'expense-report': ['Expense report'],
  'invoice-generator': ['Invoice'],
  'invoice-hours': ['Invoice', /Billable work[\s\S]*2,000\.00/],
  'packing-slip': ['Packing slip'],
  'proforma-invoice': ['Pro forma invoice'],
  'purchase-order': ['Purchase order'],
  'quote-generator': ['Quote'],
  'receipt-generator': ['Receipt'],
  'mnemonic-backup-sheet': ['Recovery phrase backup'],
  'text-pagination': ['Pack my box with five dozen liquor jugs'],
  'address-labels': ['Ada Lovelace'],
  'qr-label-sheet': ['Sample caption'],
  'docx-to-pdf': ['Local Word test'],
  'html-to-pdf': ['Local title', /Test body\./],
  'markdown-to-pdf': ['Local title', /Subheading[\s\S]*Example and bold/],
  'pptx-to-pdf': ['Local PowerPoint slide'],
  'text-to-pdf': ['Plain fixture text.'],
  'latex-editor': ['Compile LaTeX using the TeX Live engine'],
};
const pagesPerPDF = {
  'pdf-insert-pages': 6,
  'pdf-stamp-overlay': 3,
  'pdf-metadata-editor': 3,
  'pdf-linearize': 3,
  'pdf-security-sanitizer': 3,
  'crop-marks': 3,
  'pdf-outline-editor': 3,
  'images-to-pdf': 2,
  'pdf-add-date': 3,
  'pdf-annotate': 3,
  'pdf-bates': 3,
  'pdf-compress': 3,
  'pdf-delete-blank': 2,
  'pdf-delete-pages': 2,
  'pdf-duplicate': 6,
  'pdf-editor': 3,
  'pdf-extract': 2,
  'pdf-flatten': 3,
  'pdf-header-footer': 3,
  'pdf-organizer': 2,
  'pdf-page-numbers': 3,
  'pdf-redact': 3,
  'pdf-remove-metadata': 3,
  'pdf-reorder': 3,
  'pdf-reverse': 3,
  'pdf-rotate': 3,
  'pdf-sign': 3,
  'pdf-studio': 3,
  'pdf-unlock': 3,
};
const pdfStamps = {
  'pdf-add-date': '2024-06-23',
  'pdf-annotate': 'Visible annotation',
  'pdf-bates': 'DOC-000001',
  'pdf-editor': 'Edited label',
  'pdf-header-footer': 'Header fixture',
  'pdf-page-numbers': '101',
  'pdf-sign': 'Fixture Signer',
};
const contentOrder = {
  'pdf-delete-blank': [1, 2],
  'pdf-delete-pages': [1, 2],
  'pdf-extract': [2, 1],
  'pdf-organizer': [2, 1],
  'pdf-reorder': [2, 1],
  'pdf-reverse': [3, 1],
  'pdf-duplicate': [1, 5],
};
function pdfText(path, options = []) {
  return toolCommand('pdftotext', ['-raw', ...options, path, '-']).toString();
}
function namedBytes(exports, matcher) {
  const file = exports.find((item) => matcher.test(item.name));
  assert.ok(file, 'Expected a ' + matcher + ' download');
  return file.bytes;
}
// pdftotext may put every word of a turned page on a line of its own.
const words = (text) => text.replace(/\s+/g, ' ');
function assertContains(value, required) {
  assert.ok(words(value).includes(words(required)), 'Expected ' + JSON.stringify(required) + ' in ' + value.slice(0, 180));
}
// exact/pdf.mjs compares the drawn pages of these.
const comparedPages = new Set(
  ('pdf-merge pdf-interleave pdf-extract-odd-even pdf-n-up pdf-booklet pdf-resize pdf-margins pdf-crop pdf-scale-pages ' +
    'pdf-color-adjust pdf-stamp-overlay pdf-watermark pdf-attach-files pdf-form-filler crop-marks').split(' '),
);
async function pdfResult(id, bytes, context) {
  const path = join(context.output, id + '-assert.pdf');
  await writeFile(path, bytes);
  if (['pdf-restrict', 'pdf-protect', 'pdf-change-password'].includes(id)) {
    const key = id === 'pdf-restrict' ? '' : 'new-fixture-pass';
    const result = toolCommand('qpdf', ['--password=' + key, '--show-encryption', path]).toString();
    assert.match(result, /AESv3/);
    assert.match(pdfText(path, key ? ['-upw', key] : []), /My test record[\s\S]*Last visible page/);
    if (id === 'pdf-restrict') {
      assert.match(result, /print high resolution: not allowed/);
      assert.match(result, /modify anything: not allowed/);
    } else {
      assert.throws(
        () => toolCommand('qpdf', ['--password=fixture-pass', '--check', path]),
        /invalid password/i,
      );
    }
    return;
  }
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  if (comparedPages.has(id)) return;
  assert.equal(doc.getPageCount(), pagesPerPDF[id] ?? 1, id + ' page count');
  const text = pdfText(path);
  if (docSpecs[id]) {
    insidePaper(toolCommand, path);
    for (const value of docSpecs[id]) {
      if (typeof value === 'string') assertContains(text, value);
      else assert.match(text, value);
    }
  } else if (id === 'images-to-pdf') {
    const resources = doc
      .getPages()
      .flatMap((page) => page.node.Resources().get(context.pdfName.of('XObject'))?.entries() || []);
    assert.equal(resources.length, 2);
    for (const [, ref] of resources) {
      const stream = doc.context.lookup(ref);
      assert.equal(stream.dict.get(context.pdfName.of('Subtype')).toString(), '/Image');
      assert.equal(stream.dict.get(context.pdfName.of('Width')).asNumber(), 384);
    }
  } else if (id === 'pdf-redact') {
    assert.doesNotMatch(pdfText(path, ['-f', '1', '-l', '1']), /My test record|Sample value/);
    assertContains(text, 'Last visible page');
    const rendered = join(context.output, id + '-preview');
    toolCommand('pdftoppm', ['-f', '1', '-l', '1', '-r', '72', '-singlefile', '-png', path, rendered]);
    const pixels = toolCommand('magick', [
      rendered + '.png',
      '-crop',
      '1x1+50+35',
      '+repage',
      '-depth',
      '8',
      'rgb:-',
    ]);
    assert.deepEqual([...pixels.subarray(0, 3)], [0, 0, 0]);
  } else if (id === 'id-photo-sheet') {
    // exact/images.mjs compares the photos of the sheet. It has no text.
  } else if (contentOrder[id]) {
    const indices = contentOrder[id];
    for (let i = 0; i < indices.length; i++) {
      const index = String(indices[i]);
      assertContains(
        pdfText(path, ['-f', index, '-l', index]),
        i < indices.length / 2 ? 'My test record' : 'Last visible page',
      );
    }
  } else {
    assertContains(text, 'My test record');
    assertContains(text, 'Last visible page');
  }
  if (pdfStamps[id]) assertContains(text, pdfStamps[id]);
  if (id === 'pdf-rotate') assert.ok(doc.getPages().every((page) => page.getRotation().angle === 90));
  if (id === 'pdf-remove-metadata') {
    assert.equal(doc.getTitle(), undefined);
    assert.equal(doc.getAuthor(), undefined);
  }
  if (id === 'pdf-flatten') {
    assert.equal(doc.getForm().getFields().length, 0);
    assertContains(text, 'Sample value');
  }
  if (id === 'pdf-unlock') assert.equal(doc.isEncrypted, false);
}
// Vector files are drawn by rsvg-convert, because ImageMagick draws them only roughly where it was built without librsvg.
const picture = (bytes, zoom) => (bytes.subarray(0, 400).includes('<svg') ? toolCommand('rsvg-convert', ['--zoom', String(zoom)], bytes) : bytes);
export function decodeCode(bytes, format) {
  // ZXing is independent of the generators.
  const drawn = toolCommand('magick', ['-', '-background', 'white', '-alpha', 'remove', '-colorspace', 'gray', '-depth', '8', 'pgm:-'], picture(bytes, 4));
  const [header, width, height] = drawn.toString('latin1', 0, 60).match(/^P5\s+(\d+)\s+(\d+)\s+255\s/);
  const pixels = drawn.subarray(header.length);
  const luminance = new RGBLuminanceSource(Uint8ClampedArray.from(pixels), Number(width), Number(height));
  const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, [format]]]);
  const { warn } = console;
  try {
    // ZXing writes a stack trace to the console for every picture without a code.
    console.warn = () => {};
    return new MultiFormatReader().decode(new BinaryBitmap(new HybridBinarizer(luminance)), hints).getText();
  } catch {
    throw new Error('No readable code in the picture');
  } finally {
    console.warn = warn;
  }
}
const qr = {
  'qr-generator': 'https://example.test/item',
  'wifi-qr': /WIFI:T:WPA;S:Fixture LAN;P:only-test-password;/,
  'vcard-qr': /BEGIN:VCARD[\s\S]*FN:Ada Tester[\s\S]*EMAIL:ada@example\.test[\s\S]*END:VCARD/,
};
const barcode = {
  'barcode-generator': 'LOCALKIT',
  'ean-barcode': '5901234123457',
  'upc-barcode': '036000291452',
};
const barcodeFormats = {
  'barcode-generator': BarcodeFormat.CODE_128,
  'ean-barcode': BarcodeFormat.EAN_13,
  'upc-barcode': BarcodeFormat.UPC_A,
};
// A QR code stands upright with a white edge of four squares around it, and both files show the same squares.
function sameSquares(files) {
  assert.deepEqual(files.map((file) => file.name), ['qrcode.png', 'qrcode.svg']);
  const [, width, height] = files[1].bytes.toString().match(/viewBox="0 0 (\d+) (\d+)"/);
  assert.equal(width, height);
  const [png, svg] = files.map(({ bytes }) => {
    const pixels = toolCommand('magick', ['-', '-background', 'white', '-alpha', 'remove', '-scale', `${width * 8}x${width * 8}!`, '-depth', '8', 'gray:-'], picture(bytes, 8));
    return Array.from({ length: Number(width) }, (_, y) => Array.from({ length: Number(width) }, (_, x) => (pixels[(y * 8 + 4) * width * 8 + x * 8 + 4] < 128 ? '#' : '.')).join(''));
  });
  assert.deepEqual(svg, png, 'The two files show different codes');
  const last = width - 5;
  const eye = (x, y) => [0, 1, 2, 3, 4, 5, 6].map((row) => png[y + row].slice(x, x + 7)).join(' ');
  const finder = '####### #.....# #.###.# #.###.# #.###.# #.....# #######';
  assert.deepEqual([eye(4, 4), eye(last - 6, 4), eye(4, last - 6)], [finder, finder, finder], 'The code does not stand upright');
  assert.ok(png.every((line, y) => (y < 4 || y > last ? !line.includes('#') : !/#/.test(line.slice(0, 4) + line.slice(last + 1)))), 'No white edge');
}
// Widths of the bars and gaps from ZXing's own tables, lines at both ends and in the middle included
const digits = (text) => [...text].map((digit) => EAN13Reader.L_PATTERNS[digit]);
const barcodeBars = {
  'barcode-generator': () => {
    const values = [104, ...[...'LOCALKIT'].map((letter) => letter.charCodeAt(0) - 32)];
    const sum = values.reduce((all, value, i) => all + value * (i || 1), 0) % 103;
    return [...values, sum, 106].map((value) => Code128Reader.CODE_PATTERNS[value]);
  },
  // The first digit 5 chooses between two sets for the left half: L G G L L G. G is L read backwards.
  'ean-barcode': () => [[1, 1, 1], ...[...'901234'].map((digit, i) => 'LGGLLG'[i] === 'G' ? [...EAN13Reader.L_PATTERNS[digit]].reverse() : EAN13Reader.L_PATTERNS[digit]), [1, 1, 1, 1, 1], ...digits('123457'), [1, 1, 1]],
  'upc-barcode': () => [[1, 1, 1], ...digits('036000'), [1, 1, 1, 1, 1], ...digits('291452'), [1, 1, 1]],
};
function straightBars(svg, wanted, text) {
  assert.ok(svg.includes(' xmlns="http://www.w3.org/2000/svg"'), 'Not an SVG file');
  const [, width, height] = svg.match(/viewBox="0 0 (\d+) (\d+)"/).map(Number);
  const bars = [...svg.matchAll(/<path stroke="#000000" stroke-width="([\d.]+)" d="([^"]*)"/g)].flatMap(([, wide, lines]) =>
    [...lines.matchAll(/M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)/g)].map((match) => [...match.slice(1).map(Number), Number(wide)]));
  assert.ok(bars.length > 20, 'No bars');
  bars.sort((a, b) => a[0] - b[0]);
  for (const [left, from, right, to] of bars) {
    assert.equal(left, right, 'A bar is not upright');
    assert.ok(Math.min(from, to) >= 0 && Math.max(from, to) <= height && Math.abs(from - to) > height / 3, 'Height of a bar');
  }
  assert.ok(new Set(bars.map((bar) => bar[3])).size === 1, 'The bars start at different heights');
  const unit = Math.min(...bars.map((bar) => bar[4]));
  const widths = bars.flatMap(([x, , , , wide], i) => (i ? [x - wide / 2 - (bars[i - 1][0] + bars[i - 1][4] / 2), wide] : [wide])).map((length) => length / unit);
  assert.deepEqual(widths, wanted().flatMap((pattern) => [...pattern]));
  const heights = [...svg.matchAll(/ d="([^"]*)"/g)].flatMap(([, line]) => line.match(/-?[\d.]+/g).filter((_, i) => i % 2).map(Number));
  near(Math.min(...heights), height - Math.max(...heights), 3 * unit, 'White above and below');
  const outlines = [...svg.matchAll(/<path d="([^"]*)"/g)].map(([, line]) => line).join('');
  assert.ok(outlines, `The text ${text} is missing under the bars`);
  // Capital letters: places from the corner of the picture, as sameSigns reads them
  assert.match(outlines, /^[MLHVCSQTZ\d\s.,-]+$/);
  const signs = sameSigns(outlines, text), edges = bars.map(([x, from, , to, wide]) => ({ left: x - wide / 2, right: x + wide / 2, bottom: Math.max(from, to) }));
  for (const [i, sign] of signs.entries()) assert.ok(edges.every((bar) => bar.right <= sign.left || bar.left >= sign.right || bar.bottom <= sign.top), `Sign ${i + 1} lies on a bar`);
  // The first digit of EAN and UPC stands in front of the bars.
  const drawn = [...edges, ...signs];
  near(Math.min(...drawn.map(({ left }) => left)), width - Math.max(...drawn.map(({ right }) => right)), unit, 'White on the left and right');
}
// The text under the bars: one shape for each sign, and the same sign has the same shape at every place. UPC writes the
// first and the last digit smaller, so shapes are compared at the same height.
function sameSigns(outlines, text) {
  const signs = [];
  for (const part of outlines.match(/M[^M]*/g)) {
    const at = part.match(/-?[\d.]+/g).map(Number);
    const xs = at.filter((_, i) => i % 2 === 0);
    const [left, right] = [Math.min(...xs), Math.max(...xs)];
    const own = signs.find((sign) => left < sign.right && right > sign.left);
    if (own) Object.assign(own, { left: Math.min(left, own.left), right: Math.max(right, own.right), at: [...own.at, ...at] });
    else signs.push({ left, right, at });
  }
  signs.sort((a, b) => a.left - b.left);
  assert.equal(signs.length, text.length, 'Signs under the bars');
  for (const sign of signs) {
    const ys = sign.at.filter((_, i) => i % 2);
    Object.assign(sign, { top: Math.min(...ys), height: Math.max(...ys) - Math.min(...ys) });
    assert.ok(sign.top > 0);
  }
  const same = (a, b) => a.at.length === b.at.length && a.at.every((value, i) => Math.abs((value - (i % 2 ? a.top : a.left)) * (b.height / a.height) - (b.at[i] - (i % 2 ? b.top : b.left))) < 0.05);
  for (let i = 0; i < text.length; i++)
    for (let k = 0; k < i; k++) assert.equal(same(signs[i], signs[k]), text[i] === text[k], `Signs ${k + 1} and ${i + 1} under the bars`);
  return signs;
}
const csvRecords = [
  ['Name', 'City', 'Score'],
  ['Ada Lovelace', 'London', '8'],
  ['Lin Chen', 'Oslo', '12'],
  ['Lin Chen', 'Oslo', '12'],
  ['Mo Bell', '', '4'],
];
const csvWithoutDuplicates = [csvRecords[0], csvRecords[1], csvRecords[2], csvRecords[4]];
const jsonRecords = [
  { name: 'Ada', score: 8 },
  { name: 'Lin', score: 12 },
];
function generatedRecords(records) {
  assert.equal(records.length, 10);
  assert.deepEqual(
    records.map((row) => Number(row.id)),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  );
  assert.ok(
    records.every(
      (row) =>
        /^\S+@example\.test$/.test(row.email) && row.name.includes(' ') && /^(true|false)$/.test(row.active),
    ),
  );
}
const textExports = {
  'subtitle-studio': /Alpha fixture subtitle/,
  'sql-playground': /Ada/,
  'pdf-text-diff': /My test record/,
};
const csvResults = {
  'csv-studio': csvRecords,
  'csv-cleaner': csvWithoutDuplicates,
  'csv-duplicates': csvWithoutDuplicates,
  'csv-formatter': csvRecords,
  'csv-to-tsv': csvRecords,
  'csv-delimiter-converter': csvRecords,
  'tsv-to-csv': [
    ['Name', 'Score'],
    ['Ada', '8'],
    ['Lin', '12'],
  ],
  'csv-sort-filter': [csvRecords[0], csvRecords[2], csvRecords[3]],
  'json-to-csv': [
    ['name', 'score'],
    ['Ada', '8'],
    ['Lin', '12'],
  ],
  'csv-split-column': [
    ['Name_1', 'Name_2', 'City', 'Score'],
    ['Ada', 'Lovelace', 'London', '8'],
    ['Lin', 'Chen', 'Oslo', '12'],
    ['Lin', 'Chen', 'Oslo', '12'],
    ['Mo', 'Bell', '', '4'],
  ],
  'csv-merge-columns': [
    ['Name', 'City', 'Score', 'Combined'],
    ['Ada Lovelace', 'London', '8', 'Ada Lovelace London'],
    ['Lin Chen', 'Oslo', '12', 'Lin Chen Oslo'],
    ['Lin Chen', 'Oslo', '12', 'Lin Chen Oslo'],
    ['Mo Bell', '', '4', 'Mo Bell '],
  ],
};
const csvObjects = csvRecords.slice(1).map(([Name, City, Score]) => ({ Name, City, Score }));
const jsonResults = {
  'csv-to-json': csvObjects,
  'json-formatter': jsonRecords,
  'json-minifier': jsonRecords,
  'json-sort-keys': jsonRecords,
  'json-path': ['Lin'],
  'json-studio': 'Ada',
  'json-flatten': { '0.name': 'Ada', '0.score': 8, '1.name': 'Lin', '1.score': 12 },
  'json-unflatten': { a: { b: 1 }, list: ['x', 'y'] },
};
const markdownExports = new Set(['markdown-editor', 'markdown-preview', 'markdown-to-html']);

export async function verifyDownloads(id, files, context) {
  if (!files.length) return false;
  const bytes = files[0].bytes;
  const { values, fixture, output } = context;
  const source = (name) => readFile(join(fixture, name));
  if (files[0].name.endsWith('.pdf')) {
    await pdfResult(id, bytes, { ...context, pdfName: (await import('pdf-lib')).PDFName });
  } else if (id === 'pdf-split') {
    const entries = await readEntries(bytes);
    assert.equal(entries.size, 3);
    for (const [i, pdfBytes] of [...entries.values()].entries()) {
      assert.equal((await PDFDocument.load(pdfBytes)).getPageCount(), 1);
      const path = join(output, `pdf-split-part-${i + 1}.pdf`);
      await writeFile(path, pdfBytes);
      const text = pdfText(path).trim();
      if (i === 1) assert.equal(text, '');
      else assertContains(text, i === 0 ? 'My test record' : 'Last visible page');
    }
  } else if (id === 'pdf-to-html') {
    assert.match(bytes.toString(), /My test record[\s\S]*<section><h2>Page 3[\s\S]*Last visible page/);
  } else if (id === 'pdf-attachments') {
    assert.equal(bytes.toString(), 'attachment fixture');
    assert.equal(files[0].name, 'note.txt');
  } else if (id === 'file-vault') {
    const entries = await readEntries(decryptFixture(bytes, values.secret));
    assert.equal(entries.get('alpha.txt').toString(), 'Alpha fixture\n');
    sameBytes(entries.get('chart.png'), await source('chart.png'));
  } else if (id === 'silence-splitter') {
    const entries = await readEntries(bytes);
    assert.ok(entries.size >= 1);
    for (const entry of entries.values()) assert.equal(entry.subarray(0, 4).toString(), 'RIFF');
  } else if (id === 'pdf-form-inspector') {
    const data = JSON.parse(bytes.toString());
    assert.equal(data.length, 3);
    assert.deepEqual(data.map((f) => f.name), ['Name', 'Subscribe', 'City']);
  } else if (id === 'epub-builder') {
    const entries = await readEntries(bytes);
    assert.equal([...entries.keys()][0], 'mimetype');
    assert.equal(entries.get('mimetype').toString(), 'application/epub+zip');
    assert.ok(entries.size >= 4);
    sameBytes(entries.get('OEBPS/cover.png'), await source('chart.png'));
  } else if (id === 'cbz-creator') {
    const entries = await readEntries(bytes);
    assert.equal(entries.size, 2);
  } else if (id === 'archive-converter') {
    const entries = await readEntries(bytes);
    assert.equal(entries.get('fixture.txt').toString(), 'Synthetic archive file');
    sameBytes(entries.get('folder/picture.png'), await source('chart.png'));
  } else if (id === 'zip-create' || id === 'batch-rename') {
    const entries = await readEntries(bytes);
    const text = id === 'zip-create' ? 'alpha.txt' : 'result.txt';
    assert.deepEqual([...entries.keys()], [text, 'chart.png']);
    sameBytes(entries.get(text), await source('alpha.txt'));
    sameBytes(entries.get('chart.png'), await source('chart.png'));
  } else if (id === 'zip-tool') {
    assert.equal(namedBytes(files, /fixture\.txt$/).toString(), 'Synthetic archive file');
    sameBytes(namedBytes(files, /picture\.png$/), await source('chart.png'));
  } else if (id === 'encrypt-file') {
    sameBytes(decryptFixture(bytes, values.secret), await source('alpha.txt'));
  } else if (id === 'decrypt-file' || id === 'base64-decode') {
    assert.equal(bytes.toString(), 'Alpine 🔐');
  } else if (id === 'rsa-key-generator' || id === 'key-pair-generator') {
    const privateKey = createPrivateKey(namedBytes(files, /private\.pem$/));
    const publicKey = createPublicKey(namedBytes(files, /public\.pem$/));
    assert.equal(publicKey.asymmetricKeyType, id === 'rsa-key-generator' ? 'rsa' : 'ed25519');
    if (id === 'rsa-key-generator') assert.equal(publicKey.asymmetricKeyDetails.modulusLength, 2048);
    const algorithm = id === 'rsa-key-generator' ? 'sha256' : null;
    const message = Buffer.from('LocalKit verification fixture');
    assert.equal(verify(algorithm, message, publicKey, sign(algorithm, message, privateKey)), true);
  } else if (id === 'ssh-key-generator') {
    const path = join(output, 'test-id_ed25519');
    await writeFile(path, bytes, { mode: 0o600 });
    const derived = toolCommand('ssh-keygen', ['-y', '-f', path]).toString().split(/\s+/).slice(0, 2);
    assert.deepEqual(
      derived,
      namedBytes(files, /\.pub$/)
        .toString()
        .split(/\s+/)
        .slice(0, 2),
    );
    assert.equal(derived[0], 'ssh-ed25519');
  } else if (qr[id] || barcode[id]) {
    if (qr[id]) sameSquares(files);
    else straightBars(bytes.toString(), barcodeBars[id], barcode[id]);
    for (const file of files) {
      const decoded = decodeCode(file.bytes, barcodeFormats[id] ?? BarcodeFormat.QR_CODE);
      const expected = qr[id] || barcode[id];
      if (expected instanceof RegExp) assert.match(decoded, expected);
      else assert.equal(decoded, expected);
    }
  } else if (csvResults[id] || id === 'mock-csv') {
    const payload = bytes.toString();
    const delimiter = id === 'csv-to-tsv' ? '\t' : id === 'csv-delimiter-converter' ? '|' : ',';
    const parsed = Papa.parse(payload, { delimiter, skipEmptyLines: true, header: id === 'mock-csv' });
    assert.deepEqual(parsed.errors, []);
    if (id === 'mock-csv') generatedRecords(parsed.data);
    else assert.deepEqual(parsed.data, csvResults[id]);
    if (id === 'csv-studio') assert.deepEqual(JSON.parse(namedBytes(files, /\.json$/)), csvObjects);
  } else if (Object.hasOwn(jsonResults, id) || id === 'mock-json' || id === 'mock-data-generator') {
    const parsed = JSON.parse(bytes);
    if (Object.hasOwn(jsonResults, id)) assert.deepEqual(parsed, jsonResults[id]);
    else generatedRecords(parsed);
  } else if (id === 'json-to-sql' || id === 'csv-to-sql' || id === 'sql-insert-generator') {
    const value = bytes.toString();
    const expected =
      id === 'json-to-sql'
        ? 'INSERT INTO "records" ("name", "score") VALUES\n  (\'Ada\', 8),\n  (\'Lin\', 12);'
        : "INSERT INTO \"records\" (\"Name\", \"City\", \"Score\") VALUES\n  ('Ada Lovelace', 'London', '8'),\n  ('Lin Chen', 'Oslo', '12'),\n  ('Lin Chen', 'Oslo', '12'),\n  ('Mo Bell', '', '4');";
    assert.equal(value, expected);
  } else if (markdownExports.has(id)) {
    assert.match(
      bytes.toString(),
      /<h1 id="local-title">Local title<\/h1>[\s\S]*<h2 id="subheading">Subheading<\/h2>[\s\S]*<a href="https:\/\/example.test\/">Example<\/a>[\s\S]*<strong>bold<\/strong>/,
    );
  } else if (id === 'html-playground' || id === 'css-playground') {
    assert.match(bytes.toString(), /<h1>(?:Hello from )?LocalKit<\/h1>/);
    assert.match(bytes.toString(), /h1 \{ color: #416c20; \}/);
    assert.match(bytes.toString(), /default-src 'none'/);
  } else if (['svg-tools', 'svg-inspector', 'svg-optimizer'].includes(id)) {
    assert.deepEqual(imageDimensions(bytes), [[20, 10]]);
    const pixel = execFileSync('magick', ['-', '-crop', '1x1+5+5', '+repage', '-depth', '8', 'rgb:-'], {
      input: bytes,
    });
    assert.deepEqual([...pixel.subarray(0, 3)], [255, 0, 0]);
  } else if (['filename-sanitizer', 'batch-watermark', 'recurring-invoice-pack', 'exif-date-renamer', 'markdown-to-docx', 'hls-ladder'].includes(id)) {
    const entries = await readEntries(bytes);
    assert.ok(entries.size > 0, id + ' archive is empty');
  } else if (id === 'tar-tool') {
    assert.equal(bytes[0], 0x1f);
    assert.equal(bytes[1], 0x8b);
  } else if (id === 'pdf-split-bookmarks') {
    const entries = await readEntries(bytes);
    assert.equal(entries.size, 3);
    for (const entry of entries.values()) assert.equal((await PDFDocument.load(entry)).getPageCount(), 1);
  } else if (Object.hasOwn(textExports, id)) {
    assert.match(bytes.toString(), textExports[id]);
  } else if (id === 'pem-der-converter') {
    assert.equal(bytes[0], 0x30);
  } else if (id === 'pem-bundle-splitter') {
    const entries = await readEntries(bytes);
    assert.ok(entries.has('certificate.pem'), 'PEM bundle is missing certificate.pem');
  } else if (id === 'wake-on-lan-builder') {
    assert.equal(bytes[0], 0xff);
  } else if (id === 'hosts-file-editor') {
    assert.match(bytes.toString(), /127\.0\.0\.1/);
  } else if (id === 'checksum-manifest') {
    assert.match(bytes.toString(), /[0-9a-f]{64}/);
  } else return false;
  return true;
}
