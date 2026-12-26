import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { createCipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BlobReader, TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFString, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';
import { writePsd } from 'ag-psd';

// With several threads, ImageMagick 7.1.1 of Debian takes 40 seconds for a pattern that one thread draws in 0.3 seconds. The checks
// run side by side anyway. This holds for every program that they start.
process.env.MAGICK_THREAD_LIMIT ??= '1';

export const fixturePassphrase = 'a sample fixture passphrase';
export const encryptedSample = 'Alpine 🔐';

// Poppler draws and measures letters with the fonts named in fonts.conf, whatever this computer has.
export const fontsFor = (program) => (program.startsWith('pdf') ? { env: { ...process.env, FONTCONFIG_FILE: fileURLToPath(new URL('./fonts.conf', import.meta.url)) } } : {});

export function toolCommand(program, args, input) {
  return execFileSync(program, args, { ...fontsFor(program), input, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'], timeout: 240000, maxBuffer: 256 * 1024 * 1024 });
}

// Puts an Exif block with GPS coordinates (degrees, minutes, seconds, direction) into a JPEG file.
function withPlace(jpeg, latitude, longitude) {
  // "Exif", a TIFF header, one entry that points to the GPS entries at 26, their values from 80
  const block = Buffer.alloc(134);
  block.write('Exif\0\0MM\0*', 'latin1');
  const tiff = block.subarray(6);
  tiff.writeUInt32BE(8, 4);
  const entry = (at, tag, type, count, value) => {
    [tag, type].forEach((number, i) => tiff.writeUInt16BE(number, at + i * 2));
    tiff.writeUInt32BE(count, at + 4);
    if (typeof value === 'string') tiff.write(value, at + 8);
    else tiff.writeUInt32BE(value, at + 8);
  };
  tiff.writeUInt16BE(1, 8);
  entry(10, 0x8825, 4, 1, 26);
  tiff.writeUInt16BE(4, 26);
  for (const [i, [degrees, minutes, seconds, direction]] of [latitude, longitude].entries()) {
    const values = 80 + i * 24;
    entry(28 + i * 24, 1 + i * 2, 2, 2, direction);
    entry(40 + i * 24, 2 + i * 2, 5, 3, values);
    [degrees, 1, minutes, 1, Math.round(seconds * 100), 100].forEach((number, k) => tiff.writeUInt32BE(number, values + k * 4));
  }
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(block.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, block, jpeg.subarray(2)]);
}

export async function makeFixtures(directory) {
  const path = (name) => join(directory, name);
  for (const folder of ['folder', 'changed', 'old/site', 'new/site', 'sizes/sub']) await mkdir(path(folder), { recursive: true });
  await Promise.all([
    writeFile(path('alpha.txt'), 'Alpha fixture\n'),
    writeFile(path('sample.sha256'), createHash('sha256').update('Alpha fixture\n').digest('hex') + '  alpha.txt\n'),
    writeFile(path('sample.eml'), 'From: Ada Lovelace <ada@example.test>\nTo: Bo <bo@example.test>\nSubject: Fixture mail\nContent-Type: multipart/mixed; boundary="BOUND"\n\n--BOUND\nContent-Type: text/plain; charset=utf-8\n\nHello from the fixture mailbox.\nSecond line here.\n--BOUND\nContent-Type: text/plain; name="note.txt"\nContent-Disposition: attachment; filename="note.txt"\nContent-Transfer-Encoding: base64\n\naGVsbG8gYXR0YWNobWVudAo=\n--BOUND--\n'),
    writeFile(path('sample.mbox'), 'From ada@example.test Wed Jan  1 10:00:00 2026\nFrom: Ada Lovelace <ada@example.test>\nSubject: First fixture\n\nFirst body text.\n\nFrom bo@example.test Wed Jan  1 11:00:00 2026\nFrom: Bo <bo@example.test>\nSubject: Second fixture\n\nSecond body text.\n'),
    writeFile(path('sample.7z'), Buffer.from('N3q8ryccAAOBD8qqJwAAAAAAAABsAAAAAAAAAPvKLysAIJsKBpnaQbsfgiWjjOxJKpzhqt3HIz7QQ+mnVXEhNpf//8ZeAAABBAYAAQknAAcLAQABIwMBAQVdAACAAAwcAAgKAebVg3MAAAUBERcAaQBuAHMAaQBkAGUALgB0AHgAdAAAABQKAQDrYbaRdYjdARIKAQDrYbaRdYjdARMKAQAYObaRdYjdARUGAQAggKSBAAA=', 'base64')),
    writeFile(path('matching.txt'), 'Alpha fixture\n'),
    writeFile(path('folder/alpha.txt'), 'Alpha fixture\n'),
    writeFile(path('folder/beta.txt'), 'Beta fixture.\n'),
    writeFile(path('sizes/small.txt'), 'abc'),
    writeFile(path('sizes/large.txt'), 'a'.repeat(30)),
    writeFile(path('sizes/sub/middle.txt'), 'a'.repeat(12)),
    writeFile(path('changed/alpha.txt'), 'Alpha changed!'),
    writeFile(path('old/site/index.html'), '<p>Welcome</p>'),
    writeFile(path('new/site/index.html'), '<p>Welcome</p>'),
    writeFile(path('old/site/about.html'), '<p>Version</p>'),
    writeFile(path('new/site/about.html'), '<p>Changed!</p>'),
    writeFile(path('old/site/old.html'), '<p>Retired</p>'),
    writeFile(path('new/site/new.html'), '<p>Started</p>'),
    writeFile(path('windows.txt'), 'one\r\ntwo\r\nthree\n'),
    writeFile(path('latin1.txt'), Buffer.from('436166e920962064e96ae0207675 0d0a'.replace(' ', ''), 'hex')),
    writeFile(path('a name: with "marks"?.txt'), 'Beta fixture.\n'),
    writeFile(
      path('vector.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="50"><rect width="120" height="50" fill="#cfff80"/></svg>',
    ),
    copyFile(
      new URL('../../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf', import.meta.url),
      path('font.ttf'),
    ),
  ]);
  // Folder Compare looks at the time of a file, too.
  for (const name of ['index', 'about'])
    for (const folder of ['old', 'new']) await utimes(path(`${folder}/site/${name}.html`), 1767258000, 1767258000);
  for (const [name, gradient] of [
    ['chart.png', '#ec3d25-#297cfc'],
    ['chart2.png', '#197043-#ffb392'],
  ]) {
    toolCommand('magick', ['-size', '384x256', 'gradient:' + gradient, path(name)]);
  }
  // The same pictures with 8 bits per colour, which the browser reads without rounding
  toolCommand('magick', [path('chart.png'), '-depth', '8', path('gradient.png')]);
  toolCommand('magick', [path('chart2.png'), '-depth', '8', path('sunset.png')]);
  // A picture that looks different after every turn, mirror and crop
  toolCommand('magick', [
    path('chart.png'),
    ...['-fill', '#ffe14d', '-draw', 'rectangle 30,24 130,84'],
    ...['-fill', '#1d3b2a', '-draw', 'circle 300,170 300,214'],
    ...['-fill', '#f7f7f7', '-draw', 'rectangle 40,180 200,190'],
    ...['-depth', '8', path('photo.png')],
  ]);
  toolCommand('magick', [path('photo.png'), '-quality', '90', path('photo.jpg')]);
  toolCommand('magick', [
    ...['-size', '700x140', 'xc:white', '-fill', 'black', '-font', path('font.ttf'), '-pointsize', '48'],
    ...['-draw', "text 40,85 'Keep your data at home'", path('words.png')],
  ]);
  // The same picture inside a transparent frame
  toolCommand('magick', [
    path('photo.png'),
    ...['(', '-size', '384x256', 'xc:black', '-fill', 'white', '-draw', 'rectangle 16,16 367,239', ')'],
    ...['-alpha', 'off', '-compose', 'CopyOpacity', '-composite', path('clear.png')],
  ]);
  for (const extension of ['jpg', 'webp', 'avif', 'bmp']) {
    toolCommand('magick', [path('chart.png'), path('chart.' + extension)]);
  }
  toolCommand('magick', [
    '-delay',
    '25',
    path('chart.png'),
    path('chart2.png'),
    '-loop',
    '0',
    path('animation.gif'),
  ]);
  toolCommand('magick', [
    path('chart.png'),
    '-set',
    'comment',
    'Synthetic private note',
    path('metadata.png'),
  ]);
  toolCommand('magick', ['-size', '384x256', 'gradient:black-white', path('contrast.png')]);
  for (const [file, background] of [
    ['cutout.png', 'white'],
    ['green.png', 'lime'],
  ]) {
    toolCommand('magick', [
      '-size',
      '384x256',
      'xc:' + background,
      '-fill',
      'black',
      '-draw',
      'rectangle 95,50 280,205',
      path(file),
    ]);
  }
  // JPEG comment segment and RIFF XMP preserve the original encoded picture data.
  const jpeg = await readFile(path('chart.jpg'));
  const note = Buffer.from('Synthetic private note');
  const segment = Buffer.alloc(4);
  segment.writeUInt16BE(0xfffe);
  segment.writeUInt16BE(note.length + 2, 2);
  await writeFile(
    path('metadata.jpg'),
    Buffer.concat([jpeg.subarray(0, 2), segment, note, jpeg.subarray(2)]),
  );
  const webp = await readFile(path('chart.webp'));
  const header = Buffer.alloc(8);
  header.write('XMP ');
  header.writeUInt32LE(note.length, 4);
  const extended = Buffer.concat([webp, header, note, Buffer.alloc(note.length % 2)]);
  extended.writeUInt32LE(extended.length - 8, 4);
  await writeFile(path('metadata.webp'), extended);
  const ffmpeg = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi'];
  for (const [name, picture] of [
    ['video.mp4', 'color=c=lime:s=640x360:r=10:d=2'],
    // A coloured test card with a white bar that crosses the picture, so that its place tells the time.
    ['film.mp4', 'testsrc2=s=640x360:r=10:d=2[card];color=white:s=40x360:r=10:d=2[bar];[card][bar]overlay=x=t*300'],
  ])
    toolCommand('ffmpeg', [
      ...[...ffmpeg, '-i', picture, '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2'],
      ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path(name)],
    ]);
  toolCommand('ffmpeg', [
    ...ffmpeg,
    '-i',
    'sine=frequency=440:duration=2',
    '-ar',
    '22050',
    '-ac',
    '2',
    path('sound.wav'),
  ]);
  toolCommand('ffmpeg', [...ffmpeg, '-i', 'sine=frequency=660:duration=1', '-ar', '22050', path('tone.wav')]);
  toolCommand('ffmpeg', [
    '-nostdin',
    '-v',
    'error',
    '-y',
    '-i',
    path('sound.wav'),
    '-af',
    'adelay=500:all=1,apad=pad_dur=0.5',
    path('silence.wav'),
  ]);
  // Left: 440 Hz and 880 Hz, right: 440 Hz only
  toolCommand('ffmpeg', [
    ...ffmpeg,
    '-i',
    'aevalsrc=0.2*sin(880*PI*t)+0.2*sin(1760*PI*t)|0.2*sin(880*PI*t):s=22050:d=2',
    path('stereo.wav'),
  ]);
  // 440 Hz, a second of silence, 660 Hz at half the strength
  toolCommand('ffmpeg', [
    ...ffmpeg,
    '-i',
    'aevalsrc=if(lt(t\\,1)\\,0.3*sin(880*PI*t)\\,if(lt(t\\,2)\\,0\\,0.15*sin(1320*PI*t))):s=22050:d=3',
    path('pause.wav'),
  ]);
  // Two still pictures of one second each
  toolCommand('ffmpeg', [
    ...ffmpeg,
    '-i',
    'color=navy:s=320x180:r=10:d=1[one];color=orange:s=320x180:r=10:d=1[two];[one][two]concat',
    '-pix_fmt',
    'yuv420p',
    path('cut.mp4'),
  ]);
  await QRCode.toFile(path('qrcode.png'), 'https://example.test');
  const still = await readFile(path('photo.jpg'));
  // The museum island in Berlin and the opera house in Sydney
  await writeFile(path('north.jpg'), withPlace(still, [52, 31, 1.2, 'N'], [13, 23, 52.8, 'E']));
  await writeFile(path('south.jpg'), withPlace(still, [33, 51, 24.48, 'S'], [151, 12, 55.08, 'E']));

  const pdf = await PDFDocument.create();
  pdf.setTitle('LocalKit PDF fixture');
  pdf.setAuthor('Test fixture');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const image = await pdf.embedPng(await readFile(path('chart.png')));
  const first = pdf.addPage([360, 270]);
  first.drawText('My test record', { x: 45, y: 224, size: 18, font });
  first.drawImage(image, { x: 160, y: 70, width: 140, height: 100 });
  const form = pdf.getForm().createTextField('Sample');
  form.setText('Sample value');
  form.addToPage(first, { x: 45, y: 48, width: 120, height: 24 });
  pdf.addPage([360, 270]);
  const last = pdf.addPage([360, 270]);
  last.drawText('Last visible page', { x: 45, y: 224, size: 18, font, color: rgb(0.2, 0.4, 0.5) });
  {
    const context = pdf.context;
    const outlineDict = PDFDict.withContext(context);
    const outlineRef = context.register(outlineDict);
    const pageRefs = pdf.getPages().map((page) => page.ref);
    const items = [
      ['Fixture chapter', 0],
      ['Details', 1],
      ['Appendix', 2],
    ].map(([title, page]) => {
      const dict = PDFDict.withContext(context);
      const ref = context.register(dict);
      dict.set(PDFName.of('Title'), PDFString.of(title));
      const dest = PDFArray.withContext(context);
      dest.push(pageRefs[page]);
      dest.push(PDFName.of('XYZ'));
      dest.push(PDFNumber.of(0));
      dest.push(PDFNumber.of(842));
      dest.push(PDFNumber.of(0));
      dict.set(PDFName.of('Dest'), dest);
      dict.set(PDFName.of('Parent'), outlineRef);
      return { dict, ref };
    });
    items.forEach((item, index) => {
      if (items[index - 1]) item.dict.set(PDFName.of('Prev'), items[index - 1].ref);
      if (items[index + 1]) item.dict.set(PDFName.of('Next'), items[index + 1].ref);
    });
    outlineDict.set(PDFName.of('Type'), PDFName.of('Outlines'));
    outlineDict.set(PDFName.of('First'), items[0].ref);
    outlineDict.set(PDFName.of('Last'), items.at(-1).ref);
    outlineDict.set(PDFName.of('Count'), PDFNumber.of(items.length));
    pdf.catalog.set(PDFName.of('Outlines'), outlineRef);
    pdf.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  }
  await pdf.attach(Buffer.from('attachment fixture'), 'note.txt', { mimeType: 'text/plain' });
  const original = await pdf.save();
  await writeFile(path('document.pdf'), original);
  {
    const solid = (w, h, [r, g, b, a]) => {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i++) { data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = b; data[i * 4 + 3] = a; }
      return { width: w, height: h, data };
    };
    // ag-psd writes the first child as the bottom layer, although its README says the opposite. The file gets no merged picture.
    const psdBytes = writePsd({
      width: 40, height: 40,
      children: [
        { name: 'BottomRed', left: 0, top: 0, width: 40, height: 40, opacity: 1, imageData: solid(40, 40, [255, 0, 0, 255]) },
        { name: 'TopBlue', left: 10, top: 10, width: 20, height: 20, opacity: 0.5, imageData: solid(20, 20, [0, 0, 255, 255]) },
      ],
    }, { generateThumbnail: false });
    await writeFile(path('sample.psd'), Buffer.from(psdBytes));
  }
  // The same document with one rectangle more, and one of the same form with other words
  const comparison = await PDFDocument.load(original);
  comparison.getPage(0).drawRectangle({ x: 245, y: 12, width: 45, height: 31, color: rgb(0.16, 0.55, 0.55) });
  await writeFile(path('sample.pdf'), await comparison.save());
  const second = await PDFDocument.create();
  const secondFont = await second.embedFont(StandardFonts.Helvetica);
  for (const words of ['Second file, sheet one', 'Second file, sheet two', 'Second file, sheet three'])
    second.addPage([360, 270]).drawText(words, { x: 45, y: 150, size: 18, font: secondFont });
  await writeFile(path('second.pdf'), await second.save());
  const single = await PDFDocument.create();
  single.addPage([360, 270]).drawText('One page', { x: 45, y: 150, size: 18, font: await single.embedFont(StandardFonts.Helvetica) });
  await writeFile(path('words.pdf'), await single.save());
  const letter = await PDFDocument.create();
  letter.addPage([612, 792]).drawText('Letter page', { x: 72, y: 700, size: 12, font: await letter.embedFont(StandardFonts.Helvetica) });
  await writeFile(path('letter.pdf'), await letter.save());
  toolCommand('qpdf', [
    '--encrypt',
    'fixture-pass',
    'owner-fixture-pass',
    '256',
    '--',
    path('document.pdf'),
    path('protected.pdf'),
  ]);

  async function zip(name, entries) {
    const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
    for (const [filename, text] of Object.entries(entries)) {
      await writer.add(filename, text instanceof Blob ? new BlobReader(text) : new TextReader(text));
    }
    await writeFile(path(name), await writer.close());
  }
  await zip('archive.zip', {
    'fixture.txt': 'Synthetic archive file',
    'folder/picture.png': new Blob([await readFile(path('chart.png'))]),
  });
  // The example key from the AWS documentation.
  await zip('leaked-key.zip', { 'settings.txt': 'aws_key = AKIAIOSFODNN7EXAMPLE\n', 'fixture.txt': 'Synthetic archive file' });
  await zip('word.docx', {
    '_rels/.rels':
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml':
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Local Word test</w:t></w:r></w:p></w:body></w:document>',
    'docProps/core.xml':
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Test title</dc:title><dc:creator>Test fixture</dc:creator><cp:lastModifiedBy>Test fixture</cp:lastModifiedBy></cp:coreProperties>',
    'docProps/custom.xml':
      '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="Client"><vt:lpwstr>Test client</vt:lpwstr></property></Properties>',
    '[Content_Types].xml':
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
  });
  await zip('slides.pptx', {
    'ppt/slides/slide1.xml':
      '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><a:p><a:r><a:t>Local PowerPoint slide</a:t></a:r></a:p></p:cSld></p:sld>',
  });

  // Fixtures for the added tool suites.
  await Promise.all([
    writeFile(path('data.csv'), 'name,city,score\nAda,London,9\nBo,Oslo,7\n'),
    writeFile(path('rows.json'), '[\n  {"name": "Ada", "zip": "00501"},\n  {"name": "Bo", "zip": null}\n]\n'),
    writeFile(path('rows.jsonl'), '{"name":"Ada","id":9007199254740993}\n{"name":"Bo","id":2}\n'),
    writeFile(path('sample.srt'), '1\n00:00:00,000 --> 00:00:01,500\nAlpha fixture subtitle\n\n2\n00:00:01,600 --> 00:00:03,000\nSecond caption\n'),
    writeFile(path('sample.rtf'), '{\\rtf1\\ansi\\deff0 {\\fonttbl {\\f0 Arial;}}\\f0\\fs24 Alpha \\b fixture\\b0 .\\par}\n'),
    writeFile(path('negative.cube'), 'TITLE "negative"\nLUT_3D_SIZE 2\n1 1 1\n0 1 1\n1 0 1\n0 0 1\n1 1 0\n0 1 0\n1 0 0\n0 0 0\n'),
    writeFile(path('sample.cube'), 'TITLE "fixture"\nLUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n'),
    writeFile(path('sample.txt.gz'), gzipSync('Alpha fixture\n')),
    writeFile(path('sample.parquet'), Buffer.from('UEFSMRUGFRoVGlwVBBUAFQQVABUAFQASAAADAAAAQWRhAgAAAEJvFQwZJQYAGRgEbmFtZRUAFgQWRhZGJggAFQYVJBUkXBUEFQAVBBUAFQAVABIAAAYAAABMb25kb24EAAAAT3NsbxUMGSUGABkYBGNpdHkVABYEFlAWUCZ+ABUGFRAVEFwVBBUAFQQVABUAFQASAAAJAAAABwAAABUCGSUGABkYBXNjb3JlFQAWBBY8Fjwm/gEAFQIZTEgEcm9vdBUGABUMJQAYBG5hbWUlAAAVDCUAGARjaXR5JQAAFQIlABgFc2NvcmUAFgQZHBk8Jk4cFQwZJQYAGRgEbmFtZRUAFgQWRhZGJggAACbOARwVDBklBgAZGARjaXR5FQAWBBZQFlAmfgAAJroCHBUCGSUGABkYBXNjb3JlFQAWBBY8Fjwm/gEAABbmAhYEABkMGApwYXJxdWV0LmpzAKYAAABQQVIx', 'base64')),
  ]);
  toolCommand('ffmpeg', [
    '-nostdin', '-v', 'error', '-y',
    '-i', path('video.mp4'),
    '-i', path('sample.srt'),
    '-map', '0', '-map', '1:0',
    '-c', 'copy', '-c:s', 'mov_text',
    path('video-sub.mp4'),
  ]);
  toolCommand('magick', ['-size', '384x256', 'gradient:red-white', path('sample.tiff')]);
  toolCommand('tar', ['-cf', path('sample.tar'), '-C', directory, 'alpha.txt']);
  {
    const ExcelJS = (await import('exceljs')).default;
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Data');
    sheet.addRows([['name', 'city', 'score'], ['Ada', 'London', 9], ['Bo', 'Oslo', 7]]);
    await book.xlsx.writeFile(path('spreadsheet.xlsx'));
  }
  {
    const initSqlJs = (await import('sql.js')).default;
    const SQL = await initSqlJs({ locateFile: () => new URL('../../node_modules/sql.js/dist/sql-wasm.wasm', import.meta.url).pathname });
    const db = new SQL.Database();
    db.run("CREATE TABLE people (name TEXT, city TEXT, score INTEGER); INSERT INTO people VALUES ('Ada', 'London', 9), ('Bo', 'Oslo', 7);");
    await writeFile(path('sample.sqlite'), Buffer.from(db.export()));
    db.close();
  }
  await zip('sample.epub', {
    'mimetype': 'application/epub+zip',
    'META-INF/container.xml': '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'OEBPS/content.opf': '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bookid">urn:uuid:fixture</dc:identifier><dc:title>Fixture Book</dc:title><dc:creator>Ada Fixture</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="ch1"/></spine></package>',
    'OEBPS/chapter1.xhtml': '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter One</title></head><body><h1>Chapter One</h1><p>Alpha fixture chapter text.</p></body></html>',
  });
  await zip('sample.odt', {
    'mimetype': 'application/vnd.oasis.opendocument.text',
    'content.xml': '<?xml version="1.0"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text><text:h>Fixture Heading</text:h><text:p>Alpha fixture paragraph.</text:p></office:text></office:body></office:document-content>',
    'meta.xml': '<?xml version="1.0"?><office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><office:meta><dc:creator>Test fixture</dc:creator></office:meta></office:document-meta>',
  });
  await zip('sample.cbz', {
    'page1.png': new Blob([await readFile(path('chart.png'))]),
    'page2.png': new Blob([await readFile(path('chart2.png'))]),
  });
  {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const form = doc.getForm();
    const nameField = form.createTextField('Name');
    nameField.addToPage(page, { x: 50, y: 700, width: 200, height: 20 });
    nameField.setText('Ada');
    const subscribe = form.createCheckBox('Subscribe');
    subscribe.addToPage(page, { x: 50, y: 660, width: 20, height: 20 });
    const city = form.createDropdown('City');
    city.addOptions(['Chicago', 'Denver']);
    city.select('Chicago');
    city.addToPage(page, { x: 50, y: 620, width: 150, height: 20 });
    await writeFile(path('sample-form.pdf'), await doc.save());
  }
  {
    const uleb = value => { let v = value >= 0 ? value * 2 : -value * 2 - 1; const out = []; do { let b = v % 128; v = Math.floor(v / 128); if (v > 0) b |= 0x80; out.push(b); } while (v > 0); return Buffer.from(out); };
    const str = s => Buffer.concat([uleb(Buffer.byteLength(s)), Buffer.from(s)]);
    const schema = JSON.stringify({ type: 'record', name: 'Person', fields: [{ name: 'name', type: 'string' }, { name: 'age', type: 'int' }, { name: 'active', type: 'boolean' }] });
    const meta = Buffer.concat([uleb(1), str('avro.schema'), uleb(Buffer.byteLength(schema)), Buffer.from(schema), uleb(0)]);
    const sync = Buffer.alloc(16, 7);
    const record = (n, age, active) => Buffer.concat([str(n), uleb(age), Buffer.from([active ? 1 : 0])]);
    const records = Buffer.concat([record('Ada', 37, true), record('Bo', 5, false)]);
    await writeFile(path('sample.avro'), Buffer.concat([Buffer.from('Obj\x01'), meta, sync, uleb(2), uleb(records.length), records, sync]));
  }
  {
    const element = (type, name, payload) => Buffer.concat([Buffer.from([type]), Buffer.from(name + '\0'), payload]);
    const cstr = s => { const b = Buffer.alloc(4 + Buffer.byteLength(s) + 1); b.writeInt32LE(Buffer.byteLength(s) + 1, 0); b.write(s, 4); return b; };
    const i32 = v => { const b = Buffer.alloc(4); b.writeInt32LE(v, 0); return b; };
    const f64 = v => { const b = Buffer.alloc(8); b.writeDoubleLE(v, 0); return b; };
    const body = Buffer.concat([element(0x02, 'name', cstr('Ada')), element(0x10, 'age', i32(37)), element(0x01, 'score', f64(9.5)), element(0x08, 'admin', Buffer.from([1]))]);
    const doc = Buffer.alloc(4 + body.length + 1); doc.writeInt32LE(doc.length, 0); body.copy(doc, 4);
    await writeFile(path('sample.bson'), doc);
  }
  {
    const el = (group, elem, vr, value) => { const head = Buffer.alloc(8); head.writeUInt16LE(group, 0); head.writeUInt16LE(elem, 2); head.write(vr, 4, 'ascii'); head.writeUInt16LE(value.length, 6); return Buffer.concat([head, value]); };
    const us = v => { const b = Buffer.alloc(2); b.writeUInt16LE(v, 0); return b; };
    const pixel = Buffer.alloc(8); [0, 21845, 43690, 65535].forEach((v, i) => pixel.writeUInt16LE(v, i * 2));
    const pxHead = Buffer.alloc(12); pxHead.writeUInt16LE(0x7fe0, 0); pxHead.writeUInt16LE(0x0010, 2); pxHead.write('OW', 4, 'ascii'); pxHead.writeUInt32LE(pixel.length, 8);
    const metaBody = Buffer.concat([el(2, 0x0002, 'UI', Buffer.from('1.2.840.10008.1.2.1\0')), el(2, 0x0010, 'UI', Buffer.from('1.2.840.10008.1.2.1\0'))]);
    const groupLength = Buffer.alloc(12); groupLength.writeUInt16LE(2, 0); groupLength.writeUInt16LE(0, 2); groupLength.write('UL', 4, 'ascii'); groupLength.writeUInt16LE(4, 6); groupLength.writeUInt32LE(metaBody.length, 8);
    const dataset = Buffer.concat([
      el(8, 0x0060, 'CS', Buffer.from('CT')),
      el(0x0010, 0x0010, 'PN', Buffer.from('Ada^Lovelace')),
      el(0x0028, 0x0010, 'US', us(2)),
      el(0x0028, 0x0011, 'US', us(2)),
      el(0x0028, 0x0100, 'US', us(16)),
      el(0x0028, 0x0103, 'US', us(0)),
      Buffer.concat([pxHead, pixel]),
    ]);
    await writeFile(path('sample.dcm'), Buffer.concat([Buffer.alloc(128), Buffer.from('DICM'), Buffer.concat([groupLength, metaBody]), dataset]));
  }
  {
    const uleb = v => { const out = []; do { let b = v % 128; v = Math.floor(v / 128); if (v > 0) b |= 0x80; out.push(b); } while (v > 0); return Buffer.from(out); };
    const section = (id, payload) => Buffer.concat([Buffer.from([id]), uleb(payload.length), payload]);
    const vec = items => Buffer.concat([uleb(items.length), ...items]);
    const name = s => Buffer.concat([uleb(Buffer.byteLength(s)), Buffer.from(s)]);
    const funcType = (params, results) => Buffer.concat([Buffer.from([0x60]), uleb(params.length), Buffer.from(params), uleb(results.length), Buffer.from(results)]);
    const body = Buffer.concat([uleb(0), Buffer.from([0x41, 0x2a, 0x0b])]);
    const wasm = Buffer.concat([
      Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]),
      section(1, vec([funcType([0x7f], []), funcType([], [0x7f])])),
      section(2, vec([Buffer.concat([name('env'), name('log'), Buffer.from([0, 0])])])),
      section(3, vec([Buffer.from([1])])),
      section(5, vec([Buffer.from([0, 1])])),
      section(7, vec([Buffer.concat([name('main'), Buffer.from([0, 1])]), Buffer.concat([name('memory'), Buffer.from([2, 0])])])),
      section(10, vec([Buffer.concat([uleb(body.length), body])])),
    ]);
    await writeFile(path('sample.wasm'), wasm);
  }
  {
    const bstr = value => `${Buffer.byteLength(value)}:${value}`;
    const pieces = Buffer.alloc(40).toString('latin1');
    const torrent = `d8:announce${bstr('http://tracker.example/announce')}4:infod6:lengthi14e4:name${bstr('test.txt')}12:piece lengthi16384e6:pieces${bstr(pieces)}ee`;
    await writeFile(path('sample.torrent'), torrent, 'latin1');
  }
  {
    // Minimal ISO9660 image: PVD at sector 16, root directory at sector 17, HELLO.TXT at sector 18.
    const sector = 2048;
    const iso = Buffer.alloc(sector * 19, 0);
    const both16 = (buf, off, value) => { buf.writeUInt16LE(value, off); buf.writeUInt16BE(value, off + 2); };
    const both32 = (buf, off, value) => { buf.writeUInt32LE(value, off); buf.writeUInt32BE(value, off + 4); };
    const pvd = sector * 16;
    iso[pvd] = 1;
    iso.write('CD001', pvd + 1, 'ascii');
    iso[pvd + 6] = 1;
    iso.write('LOCALKIT FIXTURE', pvd + 40, 'ascii');
    both32(iso, pvd + 80, 19);
    both16(iso, pvd + 120, 1);
    both16(iso, pvd + 124, 1);
    both16(iso, pvd + 128, sector);
    const dirRecord = (off, extent, size, flags, nameBytes) => {
      const nameLength = nameBytes.length;
      iso[off] = 33 + nameLength + (nameLength % 2 === 0 ? 1 : 0);
      both32(iso, off + 2, extent);
      both32(iso, off + 10, size);
      iso[off + 18] = 126; iso[off + 19] = 1; iso[off + 20] = 1;
      iso[off + 25] = flags;
      both16(iso, off + 28, 1);
      iso[off + 32] = nameLength;
      iso.set(nameBytes, off + 33);
    };
    const rootRecord = Buffer.alloc(34, 0);
    rootRecord[0] = 34;
    both32(rootRecord, 2, 17);
    both32(rootRecord, 10, sector);
    rootRecord[18] = 126; rootRecord[19] = 1; rootRecord[20] = 1;
    rootRecord[25] = 2;
    both16(rootRecord, 28, 1);
    rootRecord[32] = 1;
    iso.set(rootRecord, pvd + 156);
    const rootDir = sector * 17;
    dirRecord(rootDir, 17, sector, 2, Buffer.from([0]));
    dirRecord(rootDir + 34, 17, sector, 2, Buffer.from([1]));
    const fileData = Buffer.from('Alpha fixture\n');
    dirRecord(rootDir + 68, 18, fileData.length, 0, Buffer.from('HELLO.TXT;1', 'ascii'));
    iso.set(fileData, sector * 18);
    await writeFile(path('sample.iso'), iso);
  }

  await Promise.all([
    writeFile(path('sample.yaml'), 'name: fixture\nitems:\n  - one\n  - two\ncount: 2\n'),
    writeFile(path('compose.yaml'), 'services:\n  app:\n    image: nginx:latest\n    ports:\n      - "8080:80"\n  db:\n    image: postgres:16\n'),
    writeFile(path('sample.toml'), 'title = "fixture"\ncount = 3\n[owner]\nname = "Ada"\n'),
    writeFile(
      path('sample.gpx'),
      '<?xml version="1.0"?><gpx version="1.1" creator="LocalKit fixture" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Fixture walk</name><trkseg><trkpt lat="51.5000" lon="-0.1200"><ele>15</ele><time>2026-01-01T09:00:00Z</time></trkpt><trkpt lat="51.5010" lon="-0.1190"><ele>18</ele><time>2026-01-01T09:01:00Z</time></trkpt></trkseg></trk></gpx>\n',
    ),
    writeFile(
      path('sample.ics'),
      'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//LocalKit//Fixture//EN\r\nBEGIN:VEVENT\r\nUID:fixture-1@localkit\r\nDTSTAMP:20260101T090000Z\r\nDTSTART:20260102T100000Z\r\nDTEND:20260102T110000Z\r\nSUMMARY:Fixture meeting\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n',
    ),
    writeFile(path('sample.msgpack'), Buffer.from('82a46e616d65a3416461a573636f726509', 'hex')),
    writeFile(path('sample.cbor'), Buffer.from('a2646e616d65634164616573636f726509', 'hex')),
  ]);
  // An icon has at most 256 pixels on each side. The size is given here, because each version of ImageMagick treats larger pictures in another way.
  toolCommand('magick', [path('chart.png'), '-resize', '128x256!', path('sample.ico')]);
  toolCommand('magick', [path('photo.png'), '-resize', '48x32!', path('icon.ico')]);
  {
    const forge = (await import('node-forge')).default;
    const keys = forge.pki.rsa.generateKeyPair(1024);
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = '01';
    cert.validity.notBefore = new Date('2026-01-01T00:00:00Z');
    cert.validity.notAfter = new Date('2027-01-01T00:00:00Z');
    const attrs = [{ name: 'commonName', value: 'fixture.example.test' }];
    cert.setSubject(attrs);
    cert.setIssuer(attrs);
    cert.sign(keys.privateKey, forge.md.sha256.create());
    await writeFile(path('sample.pem'), forge.pki.certificateToPem(cert));
  }

  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const context = Buffer.from('LocalKit\0v1\0');
  const key = scryptSync(fixturePassphrase, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(context);
  const bytes = Buffer.concat([
    context,
    salt,
    nonce,
    cipher.update(Buffer.from(encryptedSample)),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  await writeFile(path('encrypted.txt.lkit'), bytes);
}
