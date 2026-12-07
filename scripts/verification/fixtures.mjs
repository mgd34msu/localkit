import { execFileSync } from 'node:child_process';
import { createCipheriv, randomBytes, scryptSync } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BlobReader, TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';

export const fixturePassphrase = 'a sample fixture passphrase';
export const encryptedSample = 'Alpine 🔐';

export function toolCommand(program, args) {
  return execFileSync(program, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });
}

export async function makeFixtures(directory) {
  const path = (name) => join(directory, name);
  await mkdir(path('folder'), { recursive: true });
  await Promise.all([
    writeFile(path('alpha.txt'), 'Alpha fixture\n'),
    writeFile(path('matching.txt'), 'Alpha fixture\n'),
    writeFile(path('folder/alpha.txt'), 'Alpha fixture\n'),
    writeFile(path('folder/beta.txt'), 'Beta fixture.\n'),
    writeFile(
      path('vector.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="50"><rect width="120" height="50" fill="#cfff80"/></svg>',
    ),
    copyFile(
      new URL('../../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf', import.meta.url),
      path('font.ttf'),
    ),
  ]);
  for (const [name, gradient] of [
    ['chart.png', '#ec3d25-#297cfc'],
    ['chart2.png', '#197043-#ffb392'],
  ]) {
    toolCommand('magick', ['-size', '384x256', 'gradient:' + gradient, path(name)]);
  }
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
  toolCommand('ffmpeg', [
    ...ffmpeg,
    '-i',
    'color=c=lime:s=640x360:r=10:d=2',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=2',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
    path('video.mp4'),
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
  await QRCode.toFile(path('qrcode.png'), 'https://example.test');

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
  await pdf.attach(Buffer.from('attachment fixture'), 'note.txt', { mimeType: 'text/plain' });
  const original = await pdf.save();
  await writeFile(path('document.pdf'), original);
  const comparison = await PDFDocument.load(original);
  comparison.getPage(0).drawRectangle({ x: 245, y: 12, width: 45, height: 31, color: rgb(0.16, 0.55, 0.55) });
  await writeFile(path('sample.pdf'), await comparison.save());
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
  await zip('word.docx', {
    '_rels/.rels':
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml':
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Local Word test</w:t></w:r></w:p></w:body></w:document>',
    '[Content_Types].xml':
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
  });
  await zip('slides.pptx', {
    'ppt/slides/slide1.xml':
      '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><a:p><a:r><a:t>Local PowerPoint slide</a:t></a:r></a:p></p:cSld></p:sld>',
  });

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
  return bytes.toString('base64');
}
