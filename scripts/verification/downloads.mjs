import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { PDFDocument } from 'pdf-lib';
import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HybridBinarizer,
  MultiFormatReader,
  RGBLuminanceSource,
} from '@zxing/library';
import Papa from 'papaparse';
import { readEntries, imageDimensions } from './images.mjs';
import { decryptFixture } from './on-screen.mjs';
import { toolCommand } from './fixtures.mjs';

export const downloadInputs = {
  'csv-delimiter-converter': { target: 'Pipe' },
  'pdf-page-numbers': { start: 101 },
  'pdf-add-date': { date: '2024-06-23' },
  'pdf-annotate': { label: 'Visible annotation' },
  'pdf-editor': { label: 'Edited label' },
};

const docSpecs = {
  'bill-generator': ['Bill', /Example item[\s\S]*25\.00/],
  'credit-note': ['Credit note', /Example item[\s\S]*25\.00/],
  'expense-report': ['Expense report', /Example item[\s\S]*25\.00/],
  'invoice-generator': ['Invoice', /Example item[\s\S]*25\.00/],
  'invoice-hours': ['Invoice', /Billable work[\s\S]*2,000\.00/],
  'packing-slip': ['Packing slip', /Example item/],
  'proforma-invoice': ['Pro forma invoice', /Example item[\s\S]*25\.00/],
  'purchase-order': ['Purchase order', /Example item[\s\S]*25\.00/],
  'quote-generator': ['Quote', /Example item[\s\S]*25\.00/],
  'receipt-generator': ['Receipt', /Example item[\s\S]*25\.00/],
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
  'pdf-form-filler': 3,
  'pdf-metadata-editor': 3,
  'pdf-linearize': 3,
  'pdf-security-sanitizer': 3,
  'crop-marks': 3,
  'pdf-outline-editor': 3,
  'images-to-pdf': 2,
  'pdf-add-date': 3,
  'pdf-annotate': 3,
  'pdf-bates': 3,
  'pdf-booklet': 2,
  'pdf-compress': 3,
  'pdf-crop': 3,
  'pdf-delete-blank': 2,
  'pdf-delete-pages': 2,
  'pdf-duplicate': 6,
  'pdf-editor': 3,
  'pdf-extract': 2,
  'pdf-extract-odd-even': 2,
  'pdf-flatten': 3,
  'pdf-header-footer': 3,
  'pdf-interleave': 6,
  'pdf-margins': 3,
  'pdf-merge': 6,
  'pdf-attach-files': 3,
  'pdf-scale-pages': 3,
  'pdf-color-adjust': 3,
  'pdf-n-up': 1,
  'pdf-organizer': 2,
  'pdf-page-numbers': 3,
  'pdf-redact': 3,
  'pdf-remove-metadata': 3,
  'pdf-reorder': 3,
  'pdf-resize': 3,
  'pdf-reverse': 3,
  'pdf-rotate': 3,
  'pdf-sign': 3,
  'pdf-studio': 3,
  'pdf-unlock': 3,
  'pdf-watermark': 3,
};
const pdfStamps = {
  'pdf-add-date': '2024-06-23',
  'pdf-annotate': 'Visible annotation',
  'pdf-bates': 'DOC-000001',
  'pdf-editor': 'Edited label',
  'pdf-header-footer': 'Header fixture',
  'pdf-page-numbers': '101',
  'pdf-sign': 'Fixture Signer',
  'pdf-watermark': 'DRAFT',
};
const contentOrder = {
  'pdf-merge': [1, 4, 3, 6],
  'pdf-interleave': [1, 2, 5, 6],
  'pdf-delete-blank': [1, 2],
  'pdf-delete-pages': [1, 2],
  'pdf-extract': [2, 1],
  'pdf-extract-odd-even': [1, 2],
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
function assertContains(value, required) {
  assert.ok(value.includes(required), 'Expected ' + JSON.stringify(required) + ' in ' + value.slice(0, 180));
}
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
  assert.equal(doc.getPageCount(), pagesPerPDF[id] ?? 1, id + ' page count');
  const text = pdfText(path);
  if (docSpecs[id]) {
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
  } else if (id === 'id-photo-sheet' || id === 'pdf-color-adjust') {
    // Photo grid sheets carry no extractable page text.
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
  if (id === 'pdf-crop')
    assert.ok(
      doc.getPages().every((page) => page.getCropBox().width === 180 && page.getCropBox().height === 36),
    );
  if (id === 'pdf-remove-metadata') {
    assert.equal(doc.getTitle(), undefined);
    assert.equal(doc.getAuthor(), undefined);
  }
  if (id === 'pdf-flatten') {
    assert.equal(doc.getForm().getFields().length, 0);
    assertContains(text, 'Sample value');
  }
  if (id === 'pdf-unlock') assert.equal(doc.isEncrypted, false);
  if (['pdf-n-up', 'pdf-resize', 'pdf-margins', 'pdf-booklet'].includes(id)) {
    assert.deepEqual(
      doc.getPage(0).getSize(),
      id === 'pdf-booklet' ? { width: 792, height: 612 } : { width: 612, height: 792 },
    );
  }
}
function decodeCode(bytes, format) {
  // ZXing is independent of the generators. Rasterize vector output locally before decoding.
  const pixels = execFileSync(
    'magick',
    [
      '-background',
      'white',
      '-density',
      '384',
      '-',
      '-alpha',
      'remove',
      '-colorspace',
      'gray',
      '-depth',
      '8',
      'gray:-',
    ],
    { input: bytes, maxBuffer: 24 * 1024 * 1024 },
  );
  const [width, height] = execFileSync('magick', ['identify', '-density', '384', '-format', '%w %h', '-'], {
    input: bytes,
  })
    .toString()
    .split(' ')
    .map(Number);
  const luminance = new RGBLuminanceSource(Uint8ClampedArray.from(pixels), width, height);
  const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, [format]]]);
  return new MultiFormatReader().decode(new BinaryBitmap(new HybridBinarizer(luminance)), hints).getText();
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
  'cert-chain-sorter': /BEGIN CERTIFICATE/,
  'secret-scanner': /AWS access key ID/,
  'toml-converter': /fixture/,
  'msgpack-viewer': /Ada/,
  'yaml-studio': /fixture/,
  'cbor-viewer': /Ada/,
  'sqlite-viewer': /Ada,London,9/,
  'spreadsheet-studio': /Ada,London,9/,
  'parquet-viewer': /Ada,London,9/,
  'sql-playground': /Ada/,
  'pdf-text-diff': /My test record/,
  'tar-browser': /Alpha fixture/,
  'odt-studio': /Alpha fixture paragraph/,
  'iso-browser': /Alpha fixture/,
  'rtf-converter': /Alpha fixture/,
  'torrent-viewer': /test\.txt/,
  'epub-reader': /Alpha fixture chapter/,
  'folder-size-report': /alpha\.txt/,
  'decompress-tool': /Alpha fixture/,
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
  } else if (id === 'pdf-to-text' || id === 'pdf-to-html') {
    assert.match(bytes.toString(), /My test record[\s\S]*Last visible page/);
    if (id === 'pdf-to-html') assert.match(bytes.toString(), /<section><h2>Page 3/);
  } else if (id === 'pdf-attachments') {
    assert.equal(bytes.toString(), 'attachment fixture');
    assert.equal(files[0].name, 'note.txt');
  } else if (id === 'file-vault') {
    const entries = await readEntries(decryptFixture(bytes, values.secret));
    assert.equal(entries.get('alpha.txt').toString(), 'Alpha fixture\n');
    assert.deepEqual(entries.get('chart.png'), await source('chart.png'));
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
    assert.deepEqual(entries.get('OEBPS/cover.png'), await source('chart.png'));
  } else if (id === 'cbz-creator') {
    const entries = await readEntries(bytes);
    assert.equal(entries.size, 2);
  } else if (id === 'archive-converter') {
    const entries = await readEntries(bytes);
    assert.equal(entries.get('fixture.txt').toString(), 'Synthetic archive file');
    assert.deepEqual(entries.get('folder/picture.png'), await source('chart.png'));
  } else if (id === 'zip-create' || id === 'batch-rename') {
    const entries = await readEntries(bytes);
    const text = id === 'zip-create' ? 'alpha.txt' : 'result.txt';
    assert.deepEqual([...entries.keys()], [text, 'chart.png']);
    assert.deepEqual(entries.get(text), await source('alpha.txt'));
    assert.deepEqual(entries.get('chart.png'), await source('chart.png'));
  } else if (id === 'zip-tool') {
    assert.equal(namedBytes(files, /fixture\.txt$/).toString(), 'Synthetic archive file');
    assert.deepEqual(namedBytes(files, /picture\.png$/), await source('chart.png'));
  } else if (id === 'encrypt-file') {
    assert.deepEqual(decryptFixture(bytes, values.secret), await source('alpha.txt'));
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
  } else if (['filename-sanitizer', 'batch-watermark', 'recurring-invoice-pack', 'exif-date-renamer', 'markdown-to-docx', 'hls-ladder', 'pdf-split-outline'].includes(id)) {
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
  } else if (id === 'ico-extractor') {
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
  } else if (id === 'wake-on-lan-builder') {
    assert.equal(bytes[0], 0xff);
  } else if (id === 'hosts-file-editor') {
    assert.match(bytes.toString(), /127\.0\.0\.1/);
  } else if (id === 'checksum-manifest') {
    assert.match(bytes.toString(), /[0-9a-f]{64}/);
  } else if (/\.(txt|md|csv|tsv|json|jsonl|ndjson|yml|yaml|html|css|sql|sh|ini|xml|svg|ics|log|conf|properties|diff|patch|asc|pem|toml|jsonld|service|snippet|example|env|editorconfig|crt|key|srt|vtt|ass)$/i.test(files[0].name)) {
    const payload = bytes.toString();
    assert.ok(payload.trim().length > 0, id + ' text export is empty');
    assert.ok(!payload.includes('\0'), id + ' text export contains NUL bytes');
  } else return false;
  return true;
}
