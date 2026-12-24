// Sample PDFs for the page and object checks, written object by object without a PDF library.

// Builds a PDF from { number: 'dictionary or value' } or { number: ['dictionary', 'stream content'] }. With `fastView` it has
// two trailers stored as streams, like files for fast web view: only the first one, which the end of the file points to,
// says where the document information is.
export function pdfFile(objects, trailer = '/Root 1 0 R', { fastView = false } = {}) {
  const parts = ['%PDF-1.7\n%\xe2\xe3\xcf\xd3\n'];
  const offsets = new Map();
  let length = parts[0].length;
  const add = (part) => {
    parts.push(part);
    length += part.length;
  };
  const numbers = Object.keys(objects).map(Number).sort((a, b) => a - b);
  const size = Math.max(...numbers) + 1;
  // One place in the file as a record of six bytes: 1, the offset and 0.
  const record = (offset) => (offset == null ? '\0\0\0\0\0\0' : `\x01${String.fromCharCode(...[24, 16, 8, 0].map((bits) => (offset >> bits) & 255))}\0`);
  const places = (number, entries, content) => `${number} 0 obj\n<< /Type /XRef /Size ${size + 2} /W [1 4 1] ${entries} /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`;
  const first = length, open = (rest) => places(size, `/Index [${size} 1] ${trailer} /Prev ${String(rest).padStart(10, '0')}`, record(first));
  if (fastView) add(open(0) + 'startxref\n0\n%%EOF\n');
  for (const number of numbers) {
    offsets.set(number, length);
    const [dictionary, content] = [objects[number]].flat();
    add(`${number} 0 obj\n`);
    add(content == null ? dictionary : `${dictionary.replace(/>>\s*$/, `/Length ${content.length} >>`)}\nstream\n${content}\nendstream`);
    add('\nendobj\n');
  }
  const start = length;
  if (fastView) {
    offsets.set(size + 1, start);
    add(places(size + 1, `/Index [0 ${size} ${size + 1} 1]`, [...Array(size).keys(), size + 1].map((i) => record(offsets.get(i))).join('')));
    add(`startxref\n${first}\n%%EOF\n`);
    return Buffer.from(parts.join('').replace(open(0), () => open(start)), 'latin1');
  }
  add(`xref\n0 ${size}\n0000000000 65535 f \n`);
  for (let i = 1; i < size; i++) {
    add(offsets.has(i) ? `${String(offsets.get(i)).padStart(10, '0')} 00000 n \n` : '0000000000 00000 f \n');
  }
  add(`trailer\n<< /Size ${size} ${trailer} >>\nstartxref\n${start}\n%%EOF\n`);
  return Buffer.from(parts.join(''), 'latin1');
}

const pageText = (n) => `SECRET PAGE ${n}`;

// Page 1 links to every other page. Every page shows the same picture and one shared form field, and holds a
// field of its own. The file has nested bookmarks, page labels, tags, layers, an attachment, a named destination,
// article threads, XMP metadata and document information.
export function manualPdf(count = 5, options) {
  const objects = {};
  const numbers = Array.from({ length: count }, (_, i) => i + 1);
  // Object numbers: every kind of object has its own thousand.
  const [page, link, back, content, shared, own, tag, bead, sharedLook, ownLook, chapter] = Array.from({ length: 11 }, (_, i) => (n) => 1000 * (i + 1) + n);
  const refs = (list) => list.map((n) => `${n} 0 R`).join(' ');
  const xmp = '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator><rdf:Seq><rdf:li>Jane XMPAUTHOR</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';
  objects[1] = `<< /Type /Catalog /Pages 2 0 R /Outlines 10 0 R /AcroForm 20 0 R /StructTreeRoot 30 0 R /MarkInfo << /Marked true >> /Lang (en-GB)
    /PageLabels << /Nums [0 << /S /r >> 2 << /S /D /P (A-) /St 7 >>] >> /Metadata 5 0 R /PageMode /UseOutlines
    /OCProperties << /OCGs [40 0 R 41 0 R] /D << /Name (Default) /Order [40 0 R [41 0 R]] /OFF [41 0 R] >> >> /Threads [50 0 R]
    /Names << /Dests << /Names [(first) [${page(1)} 0 R /Fit] (last) << /D [${page(count)} 0 R /XYZ 0 700 null] >>] >> /EmbeddedFiles << /Names [(invoice.txt) 60 0 R] >> >> >>`;
  objects[2] = `<< /Type /Pages /Count ${count} /Kids [${refs(numbers.map(page))}] /MediaBox [0 0 612 792] /Resources 3 0 R >>`;
  objects[3] = '<< /Font << /F1 4 0 R >> /XObject << /Logo 6 0 R >> /Properties << /Seen 40 0 R /Draft 41 0 R >> >>';
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[5] = ['<< /Type /Metadata /Subtype /XML >>', xmp];
  let seed = 7;
  const pixels = Array.from({ length: 30000 }, () => String.fromCharCode((seed = (seed * 16807) % 2147483647) & 255)).join('');
  objects[6] = ['<< /Type /XObject /Subtype /Image /Width 100 /Height 100 /ColorSpace /DeviceRGB /BitsPerComponent 8 >>', pixels];
  objects[7] = '<< /Title (Manual with Umlaut \\374) /Author (Jane Author) /Company (Acme Secret) /CreationDate (D:20240101060000Z) >>';

  // Bookmarks: one for each page, page 3 nested below page 2, and one that opens a web address.
  objects[10] = `<< /Type /Outlines /First ${chapter(1)} 0 R /Last ${chapter(count + 1)} 0 R /Count ${count} >>`;
  const top = numbers.filter((n) => n !== 3);
  top.forEach((n, i) => {
    const previous = i ? `/Prev ${chapter(top[i - 1])} 0 R` : '';
    objects[chapter(n)] = `<< /Title (Chapter ${n}) /Parent 10 0 R /Next ${chapter(top[i + 1] || count + 1)} 0 R ${previous} ${n % 2 ? `/Dest [${page(n)} 0 R /XYZ 0 700 0]` : `/A << /S /GoTo /D [${page(n)} 0 R /Fit] >>`} ${n === 2 && count > 2 ? `/First ${chapter(3)} 0 R /Last ${chapter(3)} 0 R /Count 1` : ''} >>`;
  });
  if (count > 2) objects[chapter(3)] = `<< /Title (Chapter 3) /Parent ${chapter(2)} 0 R /Dest [${page(3)} 0 R /Fit] >>`;
  objects[chapter(count + 1)] = `<< /Title (Website) /Parent 10 0 R /Prev ${chapter(top.at(-1))} 0 R /A << /S /URI /URI (https://example.test/) >> >>`;

  // Form: "Shared" has one box on every page, "Own.n" one box on page n.
  objects[20] = `<< /Fields [21 0 R 22 0 R] /DA (/Helv 0 Tf 0 g) /DR << /Font << /Helv 4 0 R >> >> /CO [${refs(numbers.map(own))}] >>`;
  objects[21] = `<< /FT /Tx /T (Shared) /V (SHAREDVALUE) /DA (/Helv 12 Tf 0 g) /Kids [${refs(numbers.map(shared))}] >>`;
  objects[22] = `<< /T (Own) /Kids [${refs(numbers.map(own))}] >>`;

  // Tags: one paragraph per page, and one that runs over pages 1 and 2.
  objects[30] = `<< /Type /StructTreeRoot /K 31 0 R /ParentTree 32 0 R /ParentTreeNextKey ${count * 2} >>`;
  objects[31] = `<< /Type /StructElem /S /Document /P 30 0 R /K [${refs([...numbers.map(tag), 33])}] >>`;
  objects[33] = `<< /Type /StructElem /S /P /P 31 0 R /ActualText (RUNS OVER ONE AND TWO) /K [<< /Type /MCR /Pg ${page(1)} 0 R /MCID 1 >> << /Type /MCR /Pg ${page(2)} 0 R /MCID 1 >>] >>`;
  objects[32] = `<< /Nums [${numbers.map((n) => `${n - 1} [${tag(n)} 0 R ${n < 3 ? '33 0 R' : ''}] ${count + n - 1} ${tag(n)} 0 R`).join(' ')}] >>`;

  objects[40] = '<< /Type /OCG /Name (Shown) >>';
  objects[41] = '<< /Type /OCG /Name (Drafts) >>';
  objects[50] = `<< /Type /Thread /F ${bead(1)} 0 R /I << /Title (Story) >> >>`;
  objects[60] = '<< /Type /Filespec /F (invoice.txt) /UF (invoice.txt) /EF << /F 61 0 R >> >>';
  objects[61] = ['<< /Type /EmbeddedFile >>', 'INVOICE CONTENT'];

  for (const n of numbers) {
    const links = n === 1 ? numbers.slice(1).map(link) : [back(n)];
    objects[page(n)] = `<< /Type /Page /Parent 2 0 R /Contents ${content(n)} 0 R /StructParents ${n - 1} /B [${bead(n)} 0 R] /Annots [${refs([...links, shared(n), own(n)])}] /Tabs /S >>`;
    if (n === 1) for (const target of numbers.slice(1)) {
      objects[link(target)] = `<< /Type /Annot /Subtype /Link /P ${page(1)} 0 R /Rect [72 ${700 - target * 20} 272 ${716 - target * 20}] /Border [0 0 1] ${target % 2 ? `/Dest [${page(target)} 0 R /Fit]` : `/A << /S /GoTo /D [${page(target)} 0 R /Fit] >>`} >>`;
    }
    objects[content(n)] = ['<< >>', `/P << /MCID 0 >> BDC BT /F1 24 Tf 72 720 Td (${pageText(n)}) Tj ET EMC
q 100 0 0 100 400 600 cm /Logo Do Q
/OC /Draft BDC BT /F1 12 Tf 72 300 Td (HIDDEN LAYER ${n}) Tj ET EMC
${n < 3 ? `/P << /MCID 1 >> BDC BT /F1 12 Tf 72 80 Td (running text ${n}) Tj ET EMC` : ''}`];
    const look = (text) => ['<< /Type /XObject /Subtype /Form /BBox [0 0 200 20] /Resources << /Font << /Helv 4 0 R >> >> >>', `/Tx BMC BT /Helv 12 Tf 2 6 Td (${text}) Tj ET EMC`];
    objects[shared(n)] = `<< /Type /Annot /Subtype /Widget /F 4 /Parent 21 0 R /P ${page(n)} 0 R /Rect [72 400 272 420] /AP << /N ${sharedLook(n)} 0 R >> >>`;
    objects[sharedLook(n)] = look('SHAREDVALUE');
    objects[own(n)] = `<< /Type /Annot /Subtype /Widget /F 4 /FT /Tx /T (${n}) /V (OWNVALUE ${n}) /DA (/Helv 12 Tf 0 g) /Parent 22 0 R /P ${page(n)} 0 R /Rect [72 360 272 380] /StructParent ${count + n - 1} /AP << /N ${ownLook(n)} 0 R >> >>`;
    objects[ownLook(n)] = look(`OWNVALUE ${n}`);
    objects[tag(n)] = `<< /Type /StructElem /S /P /P 31 0 R /Pg ${page(n)} 0 R /ActualText (SPOKEN ${n}) /K [0 << /Type /OBJR /Obj ${own(n)} 0 R /Pg ${page(n)} 0 R >>] >>`;
    objects[bead(n)] = `<< /Type /Bead /T 50 0 R /P ${page(n)} 0 R /R [0 0 100 100] /N ${bead(1 + (n % count))} 0 R /V ${bead(1 + ((n + count - 2) % count))} 0 R >>`;
  }
  // The links of pages 2 and up lead back to page 1 and use a name.
  for (const n of numbers.slice(1)) objects[back(n)] = `<< /Type /Annot /Subtype /Link /P ${page(n)} 0 R /Rect [72 650 172 666] /Dest (first) >>`;
  return pdfFile(objects, '/Root 1 0 R /Info 7 0 R', options);
}

// Two pages, and everything that a PDF says once for the whole file: title, author, language, how it opens, output colours,
// XMP metadata, a named place, a script and a file view. Every value holds `name`, also that of the field Name on page 1.
export const wholePdf = (name) => pdfFile({
  1: `<< /Type /Catalog /Pages 2 0 R /Lang (${name}-LANG) /ViewerPreferences << /DisplayDocTitle true >> /OpenAction [4 0 R /Fit] /AA << /WP 9 0 R >> /OutputIntents [<< /Type /OutputIntent /S /GTS_PDFA1 /OutputConditionIdentifier (${name} COLOURS) >>]
    /Metadata 7 0 R /Collection << /Type /Collection /D (${name} VIEW) >> /AcroForm << /Fields [5 0 R] /DR << /Font << /Helv 6 0 R >> >> /DA (/Helv 12 Tf 0 g) >> /Names << /Dests << /Names [(place) [4 0 R /XYZ 0 100 0]] >> /JavaScript << /Names [(boot) 9 0 R] >> >> >>`,
  2: '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] /MediaBox [0 0 200 200] >>',
  3: '<< /Type /Page /Parent 2 0 R /Resources << >> /Annots [5 0 R] /Contents 10 0 R >>', 4: '<< /Type /Page /Parent 2 0 R /Resources << >> /Contents 11 0 R >>',
  5: `<< /Type /Annot /Subtype /Widget /FT /Tx /T (Name) /V (${name} VALUE) /Rect [10 10 190 40] /P 3 0 R /F 4 >>`,
  6: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', 7: ['<< /Type /Metadata /Subtype /XML >>', `<x:xmpmeta xmlns:x="adobe:ns:meta/">${name} XMP</x:xmpmeta>`],
  8: `<< /Title (${name} TITLE) /Author (${name} AUTHOR) >>`, 9: `<< /S /JavaScript /JS (${name} SCRIPT) >>`,
  10: ['<< >>', `% ${name} PAGE 1`], 11: ['<< >>', `% ${name} PAGE 2`],
}, '/Root 1 0 R /Info 8 0 R');

// Eight pages that all look the same to the reader, 400 x 300 points, but are stored with different rotations,
// crop boxes and origins. Text outside the crop box reads CROPPED AWAY.
export const viewKinds = ['plain', 'rotated 90', 'rotated 180', 'rotated 270', 'crop box', 'shifted origin', 'crop box and rotated 90', 'user unit 2'];
export function viewsPdf({ blank = false, kinds = viewKinds } = {}) {
  const layouts = {
    plain: { box: [0, 0, 400, 300] },
    'rotated 90': { box: [0, 0, 300, 400], rotate: 90 },
    'rotated 180': { box: [0, 0, 400, 300], rotate: 180 },
    'rotated 270': { box: [0, 0, 300, 400], rotate: 270 },
    'crop box': { box: [100, 150, 500, 450], media: [0, 0, 612, 792] },
    'shifted origin': { box: [-100, 50, 300, 350] },
    'crop box and rotated 90': { box: [100, 150, 400, 550], media: [-50, -50, 612, 792], rotate: 90 },
    'user unit 2': { box: [20, 10, 220, 160], unit: 2 },
  };
  const objects = {
    1: '<< /Type /Catalog /Pages 2 0 R >>',
    2: `<< /Type /Pages /Count ${kinds.length} /Kids [${kinds.map((_, i) => `${10 + i} 0 R`).join(' ')}] >>`,
    3: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  };
  kinds.forEach((kind, i) => {
    const { box: [left, bottom, right, top], media, rotate = 0, unit = 1 } = layouts[kind];
    const matrix = {
      0: `${1 / unit} 0 0 ${1 / unit} ${left} ${bottom}`,
      90: `0 1 -1 0 ${right} ${bottom}`,
      180: `-1 0 0 -1 ${right} ${top}`,
      270: `0 -1 1 0 ${left} ${top}`,
    }[rotate];
    objects[10 + i] = `<< /Type /Page /Parent 2 0 R /MediaBox [${(media || [left, bottom, right, top]).join(' ')}] ${media ? `/CropBox [${left} ${bottom} ${right} ${top}]` : ''} ${rotate ? `/Rotate ${rotate}` : ''} ${unit > 1 ? `/UserUnit ${unit}` : ''} /Resources << /Font << /F1 3 0 R >> >> /Contents ${50 + i} 0 R >>`;
    objects[50 + i] = ['<< >>', blank ? 'q Q' : `q ${matrix} cm BT /F1 20 Tf 40 250 Td (Upright heading) Tj ET 0 0 1 RG 3 w 150 60 80 80 re S 1 0 0 rg 0 0 12 12 re f Q
${media ? `BT /F1 12 Tf ${right + 5} ${top + 20} Td (CROPPED AWAY) Tj ET` : ''}`];
  });
  return pdfFile(objects);
}

// Scripts in every place that can hold one, a program start, a form that sends data, a normal web link and an attachment.
export function scriptsPdf() {
  return pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R /OpenAction 3 0 R /AA << /WC << /S /JavaScript /JS (CLOSESCRIPT) >> >> /Outlines 4 0 R /AcroForm 5 0 R /Names << /JavaScript << /Names [(boot) 6 0 R] >> /EmbeddedFiles << /Names [(invoice.txt) 7 0 R] >> >> /AF [7 0 R] >>',
    2: '<< /Type /Pages /Count 1 /Kids [10 0 R] >>',
    3: '<< /S /JavaScript /JS 30 0 R >>',
    30: ['<< >>', 'OPENSCRIPT'],
    4: '<< /Type /Outlines /First 40 0 R /Last 41 0 R /Count 2 >>',
    40: '<< /Title (Scripted bookmark) /Parent 4 0 R /Next 41 0 R /A << /S /JavaScript /JS (BOOKMARKSCRIPT) >> >>',
    41: '<< /Title (Normal bookmark) /Parent 4 0 R /Prev 40 0 R /Dest [10 0 R /Fit] >>',
    5: '<< /Fields [50 0 R] /DA (/Helv 12 Tf 0 g) /DR << /Font << /Helv 8 0 R >> >> >>',
    50: '<< /FT /Tx /T (Total) /V (42) /AA << /K << /S /JavaScript /JS (FIELDKEYSCRIPT) >> /C 51 0 R >> /Kids [20 0 R 21 0 R] >>',
    51: '<< /S /JavaScript /JS (CALCULATESCRIPT) >>',
    6: '<< /S /JavaScript /JS (BOOTSCRIPT) >>',
    7: '<< /Type /Filespec /F (invoice.txt) /UF (invoice.txt) /EF << /F 70 0 R >> >>',
    70: ['<< /Type /EmbeddedFile >>', 'INVOICE CONTENT'],
    8: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    // The font is named AA and the picture A, like the keys that hold actions.
    10: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Resources << /Font << /AA 8 0 R >> /XObject << /A 12 0 R >> >> /Contents 11 0 R /AA << /O << /S /JavaScript /JS (PAGESCRIPT) >> >> /Annots [20 0 R 21 0 R 22 0 R 23 0 R 24 0 R 25 0 R 26 0 R] >>',
    11: ['<< >>', 'BT /AA 20 Tf 40 250 Td (Visible page text) Tj ET q 50 0 0 50 300 200 cm /A Do Q'],
    12: ['<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 >>', '\x20\x80\xc0'],
    20: '<< /Type /Annot /Subtype /Widget /F 4 /Parent 50 0 R /P 10 0 R /Rect [40 200 140 220] /AA << /E << /S /JavaScript /JS (WIDGETSCRIPT) >> >> >>',
    21: '<< /Type /Annot /Subtype /Widget /F 4 /Parent 50 0 R /P 10 0 R /Rect [40 170 140 190] >>',
    22: '<< /Type /Annot /Subtype /Link /P 10 0 R /Rect [40 140 140 160] /A << /S /URI /URI (https://example.test/keep) /Next << /S /JavaScript /JS (CHAINEDSCRIPT) /Next << /S /GoTo /D [10 0 R /Fit] >> >> >> >>',
    23: '<< /Type /Annot /Subtype /Link /P 10 0 R /Rect [40 110 140 130] /A << /S /JavaScript /JS (LINKSCRIPT) >> >>',
    24: '<< /Type /Annot /Subtype /Link /P 10 0 R /Rect [40 80 140 100] /A << /S /Launch /F (setup-program.exe) >> >>',
    25: '<< /Type /Annot /Subtype /Link /P 10 0 R /Rect [40 50 140 70] /A << /S /URI /URI (https://example.test/list) /Next [<< /S /SubmitForm /F << /FS /URL /F (https://example.test/submit) >> >> << /S /JavaScript /JS (LISTEDSCRIPT) >>] >> >>',
    26: '<< /Type /Annot /Subtype /FileAttachment /P 10 0 R /Rect [200 50 220 70] /Contents (pinned) /FS << /Type /Filespec /F (pinned.txt) /EF << /F 71 0 R >> >> >>',
    71: ['<< /Type /EmbeddedFile >>', 'PINNED CONTENT'],
  });
}

// XMP metadata on the document, a page and a picture, private data of a layout program, and custom information fields.
// `type` is what the blocks say about themselves. Some programs leave it out.
export function metadataPdf(type = '/Type /Metadata /Subtype /XML', options) {
  const xmp = (name) => [`<< ${type} >>`, `<x:xmpmeta xmlns:x="adobe:ns:meta/"><creator>${name}</creator></x:xmpmeta>`];
  return pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R /Metadata 3 0 R /PieceInfo << /LayoutApp << /LastModified (D:20240101) /Private 7 0 R >> >> >>',
    2: '<< /Type /Pages /Count 1 /Kids [10 0 R] >>',
    3: xmp('DOCUMENTAUTHOR'),
    4: xmp('PAGEAUTHOR'),
    5: xmp('PICTUREAUTHOR'),
    6: '<< /Title (Old title) /Author (INFOAUTHOR) /Company (COMPANYFIELD) /CreationDate (D:20240101060000Z) /Producer (Test) >>',
    7: ['<< >>', 'PRIVATEAUTHOR'],
    8: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    // Nothing refers to this object any more, as in a file edited by an older version.
    9: xmp('ORPHANAUTHOR'),
    10: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Metadata 4 0 R /Resources << /Font << /Metadata 8 0 R >> /XObject << /Im 12 0 R >> >> /Contents 11 0 R >>',
    11: ['<< >>', 'BT /Metadata 20 Tf 40 250 Td (Visible page text) Tj ET q 50 0 0 50 300 200 cm /Im Do Q'],
    12: ['<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Metadata 5 0 R >>', '\x20\x80\xc0'],
  }, '/Root 1 0 R /Info 6 0 R', options);
}

// A filled-in form whose stored drawings are empty or old, or are missing. With `ask` it asks readers to draw the values
// themselves, as LibreOffice does. A reader then shows answersShown, and no page may show answersKept.
export const answersShown = ['CURRENT', 'WRITTEN', 'UNDRAWN', 'TICKED', 'Chosen name', 'INHERITED'];
export const answersKept = ['OUTDATED', 'HIDDENVALUE', 'PASSWORDVALUE', 'storedname', 'BLANKONPURPOSE'];
export function answersPdf({ ask = true } = {}) {
  const look = (words, box = '0 0 160 16') => [`<< /Type /XObject /Subtype /Form /BBox [${box}] /Resources << /Font << /Helv 4 0 R >> >> >>`, words ? `/Tx BMC q BT /Helv 10 Tf 2 4 Td (${words}) Tj ET Q EMC` : '/Tx BMC\nEMC'];
  const fields = [
    '/FT /Tx /T (old) /V (CURRENT) /AP << /N 30 0 R >>', '/FT /Tx /T (empty) /V (WRITTEN) /AP << /N 31 0 R >>', '/FT /Tx /T (none) /V (UNDRAWN)',
    '/FT /Btn /T (tick) /V /Yes /AS /Yes /AP << /N << /Off 31 0 R /on 32 0 R >> >>', '/FT /Btn /T (untied) /V /Yes /AS /Yes /AP << /N << /Off 31 0 R >> >>',
    '/FT /Ch /Ff 131072 /T (menu) /V (storedname) /Opt [[(other) (Other name)] [(storedname) (Chosen name)]] /AP << /N 31 0 R >>',
    '/Parent 9 0 R /AP << /N 31 0 R >>', '/FT /Tx /T (hidden) /V (HIDDENVALUE) /F 2 /AP << /N 31 0 R >>', '/FT /Tx /Ff 8192 /T (password) /V (PASSWORDVALUE) /AP << /N 31 0 R >>',
    `/FT /Tx /T (script) /V (${ask ? '' : 'BLANKONPURPOSE'}) /AA << /F << /S /JavaScript /JS (hideZero\\(\\)) >> >> /AP << /N 31 0 R >>`,
  ];
  const boxes = fields.map((_, i) => 10 + i);
  return pdfFile({
    1: `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${boxes.map(n => (n === 16 ? 9 : n)).join(' 0 R ')} 0 R] ${ask ? '/NeedAppearances true' : ''} /DA (/Helv 10 Tf 0 g) /DR << /Font << /Helv 4 0 R >> >> >> >>`,
    2: '<< /Type /Pages /Count 2 /Kids [3 0 R 5 0 R] /MediaBox [0 0 400 300] >>',
    3: `<< /Type /Page /Parent 2 0 R /Resources << /Font << /Helv 4 0 R >> >> /Contents 6 0 R /Annots [${boxes.join(' 0 R ')} 0 R] >>`,
    4: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    5: '<< /Type /Page /Parent 2 0 R /Resources << >> /Annots [7 0 R] >>',
    6: ['<< >>', 'BT /Helv 10 Tf 20 10 Td (Page text) Tj ET'],
    7: '<< /Type /Annot /Subtype /Widget /Parent 9 0 R /F 4 /P 5 0 R /Rect [20 200 180 216] /AP << /N 33 0 R >> >>',
    9: '<< /FT /Tx /T (shared) /V (INHERITED) /Q 2 /Kids [16 0 R 7 0 R] >>',
    30: look('OUTDATED'), 31: look(''), 32: look('TICKED'), 33: look('INHERITED'),
    ...Object.fromEntries(fields.map((entries, i) => [boxes[i], `<< /Type /Annot /Subtype /Widget /P 3 0 R /Rect [20 ${270 - i * 24} 180 ${286 - i * 24}] ${entries.includes('/F 2') ? '' : '/F 4'} ${entries} >>`])),
  });
}

// A form that asks readers to draw its values. Its fields use several fonts, and three of them have a script that shows the
// value as an amount or a date. The last value is UTF-8, written as hexadecimal digits with a space and a line break.
// Each entry: [name, stored value, stored drawing, font of the field, font of the drawing, has a script].
// formattedShown is what a page must show afterwards.
export const formattedFields = [
  ['same', '(Same text)', 'Same text', 'Helv', 'CoOb'], ['changed', '(Newer text)', 'Older text', 'TiRo', 'TiRo'], ['blank', '(Bold text)', '', 'CoBo', 'CoBo'],
  ['amount', '(1234.5)', '$1,234.50', 'Helv', 'Helv', true], ['date', '(2024-06-23)', '23 June 2024', 'Helv', 'Helv', true],
  ['total', '(99.5)', '$0.00', 'TiBI', 'Helv', true], ['utf8', '<EFBBBF 4AC3BC7\n267656E>', '', 'Helv', 'Helv'],
];
export const formattedShown = ['Same text', 'Newer text', 'Bold text', '$1,234.50', '23 June 2024', '99.5', 'J\xfcrgen'];
export function formattedPdf() {
  const fonts = { Helv: 'Helvetica', TiRo: 'Times-Roman', TiBI: 'TimesNewRomanPS-BoldItalicMT', CoBo: 'Courier-Bold', CoOb: 'Courier-Oblique' };
  const list = Object.keys(fonts).map((name, i) => `/${name} ${4 + i} 0 R`).join(' ');
  const boxes = formattedFields.map((_, i) => `${20 + i} 0 R`).join(' ');
  return pdfFile({
    1: `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${boxes}] /NeedAppearances true /DA (/Helv 0 Tf 0 g) /DR << /Font << ${list} >> >> >> >>`, 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    3: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Resources << >> /Annots [${boxes}] >>`, 9: '<< /Title <EFBBBF 4AC3BC7267656E> /Author (\\357\\273\\277\\303\\226zil) >>',
    ...Object.fromEntries(Object.values(fonts).map((font, i) => [4 + i, `<< /Type /Font /Subtype /Type1 /BaseFont /${font} /Encoding /WinAnsiEncoding >>`])),
    ...Object.fromEntries(formattedFields.flatMap(([name, value, shown, font, drawn, script], i) => [
      [20 + i, `<< /Type /Annot /Subtype /Widget /FT /Tx /T (${name}) /V ${value} /DA (/${font} 12 Tf 0 g) /F 4 /P 3 0 R /Rect [20 ${260 - i * 30} 220 ${280 - i * 30}] /AP << /N ${40 + i} 0 R >> ${script ? '/AA << /F << /S /JavaScript /JS (format\\(\\)) >> >>' : ''} >>`],
      [40 + i, [`<< /Type /XObject /Subtype /Form /BBox [0 0 200 20] /Resources << /Font << ${list} >> >> >>`, shown ? `/Tx BMC q BT /${drawn} 12 Tf 2 5 Td (${shown}) Tj ET Q EMC` : '/Tx BMC EMC']],
    ])),
  }, '/Root 1 0 R /Info 9 0 R');
}

// A page with nothing but a ticked box, and an empty page. LibreOffice stores the drawing of the tick under another name
// than the one the box asks for, which is Yes.
export const tickPdf = (name = 'on') => pdfFile({
  1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R] /NeedAppearances true >> >>', 2: '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] /MediaBox [0 0 200 100] >>',
  3: '<< /Type /Page /Parent 2 0 R /Resources << >> /Annots [5 0 R] >>', 4: '<< /Type /Page /Parent 2 0 R /Resources << >> >>',
  5: `<< /Type /Annot /Subtype /Widget /FT /Btn /T (Agree) /V /Yes /AS /Yes /F 4 /P 3 0 R /Rect [20 60 40 80] /AP << /N << /Off 6 0 R /${name} 7 0 R >> >> >>`,
  6: ['<< /Subtype /Form /BBox [0 0 20 20] >>', ''], 7: ['<< /Subtype /Form /BBox [0 0 20 20] >>', '2 2 16 16 re f'],
});

// Scripts and program starts in actions that also have entries which belong to other objects, or a kind that nobody knows.
// The tags have elements called Sound and Launch, a colour space is named A, and a role is named AA. None of them is an action.
export function oddActionsPdf() {
  const links = [
    '/A << /S /JavaScript /JS (EXTRASCRIPT) /P 1 /K 0 >>', '/A << /Type /Foo /S /Launch /F (setup-program.exe) >>', '/PA << /S /JavaScript /JS (PREVIOUSSCRIPT) /P 1 >>',
    '/A << /S /URI /URI (https://example.test/keep) /Next [<< /S /JavaScript /JS (NEXTSCRIPT) /K 1 >> << /S /URI /URI (https://example.test/after) >>] >>',
    '/A << /S /Whatever /Next << /S /JavaScript /JS (UNKNOWNSCRIPT) /Type /Annot >> >>', '/AA << /E << /S /GoTo /D [10 0 R /Fit] >> /X << /S /Whatever >> >>',
  ];
  return pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R /AA << /WC << /S /GoTo /D [10 0 R /Fit] >> /WS << /S /Whatever >> >> /OpenAction << /S /JavaScript /JS (OPENSCRIPT) /P 1 >> /AcroForm << /Fields [5 0 R] >> /StructTreeRoot 6 0 R /Names << /JavaScript << /Names [(boot) << /S /JavaScript /JS (BOOTSCRIPT) /K 1 >>] >> >> >>',
    2: '<< /Type /Pages /Count 1 /Kids [10 0 R] >>',
    5: '<< /FT /Tx /T (Total) /AA << /C << /S /JavaScript /JS (FIELDSCRIPT) /P 1 >> /Odd null >> >>',
    6: '<< /Type /StructTreeRoot /K [7 0 R 8 0 R] /RoleMap << /AA /P /Sound /Span /Launch /Span >> >>',
    7: '<< /Type /StructElem /S /Sound /P 6 0 R /ActualText (TAGONE) >>', 8: '<< /S /Launch /P 6 0 R /ActualText (TAGTWO) /A [<< /O /Layout /Placement /Block >> 0] >>',
    10: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Resources << /ColorSpace << /A [/Indexed [/ICCBased 12 0 R] 1 <000000FFFFFF>] >> >> /Contents 11 0 R /AA << /O << /S /GoTo /D [10 0 R /Fit] >> /C << /S /Whatever >> >> /Annots [${links.map((_, i) => `${20 + i} 0 R`).join(' ')}] >>`,
    11: ['<< >>', '/A cs 0 sc 20 20 50 50 re f'], 12: ['<< /N 3 /Alternate /DeviceRGB >>', 'PROFILE'],
    ...Object.fromEntries(links.map((entries, i) => [20 + i, `<< /Type /Annot /Subtype /Link /Rect [40 ${140 - i * 20} 140 ${155 - i * 20}] ${entries} >>`])),
  });
}

// A PDF from a list of pages. Each is a text, or { text or content, size: [width, height], extra: more page entries }.
// `bookmarks` is a list of [title as written in the file, page number from 1]. Numbers 6 to 99 are free for `more` objects.
export function textPdf(pages, { more = {}, catalog = '', bookmarks = [] } = {}) {
  const objects = {
    2: `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${100 + i} 0 R`).join(' ')}] >>`,
    4: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', 5: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>', ...more,
  };
  const first = 100 + 2 * pages.length;
  if (bookmarks.length) objects[first] = `<< /Type /Outlines /First ${first + 1} 0 R /Last ${first + bookmarks.length} 0 R /Count ${bookmarks.length} >>`;
  bookmarks.forEach(([title, page], i) => {
    objects[first + 1 + i] = `<< /Title ${title} /Parent ${first} 0 R /Dest [${99 + page} 0 R /Fit] ${i ? `/Prev ${first + i} 0 R` : ''} ${i < bookmarks.length - 1 ? `/Next ${first + 2 + i} 0 R` : ''} >>`;
  });
  objects[1] = `<< /Type /Catalog /Pages 2 0 R ${bookmarks.length ? `/Outlines ${first} 0 R` : ''} ${catalog} >>`;
  pages.forEach((entry, i) => {
    const { text, content, size: [width, height] = [612, 792], extra = '' } = typeof entry === 'string' ? { text: entry } : entry;
    objects[100 + i] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] ${extra.includes('/Resources') ? '' : '/Resources << /Font << /F 4 0 R /B 5 0 R >> >>'} /Contents ${100 + pages.length + i} 0 R ${extra} >>`;
    objects[100 + pages.length + i] = ['<< >>', content ?? `BT /F 12 Tf 72 ${height - 72} Td (${text}) Tj ET`];
  });
  return pdfFile(objects);
}
export const numberedPages = (count, word = 'Body of page') => Array.from({ length: count }, (_, i) => `${word} ${i + 1}`);
// A text field, two checkboxes, a dropdown whose second choice is stored as BE, a radio group and an empty signature box.
export function contractPdf() {
  const box = (more, top) => `<< /Type /Annot /Subtype /Widget /F 4 /Rect [72 ${top - 20} ${/Btn/.test(more) ? 92 : 272} ${top}] ${more} >>`;
  const states = (on) => `/AP << /N << /${on} 8 0 R /Off 9 0 R >> >>`;
  return textPdf([{ text: 'Contract', extra: '/Annots [20 0 R 21 0 R 22 0 R 23 0 R 24 0 R 26 0 R 27 0 R]' }], {
    catalog: '/AcroForm << /Fields [20 0 R 21 0 R 22 0 R 23 0 R 24 0 R 25 0 R] /DR << /Font << /Helv 4 0 R >> >> /DA (/Helv 12 Tf 0 g) >>',
    more: {
      8: ['<< /Type /XObject /Subtype /Form /BBox [0 0 20 20] >>', '0 0 20 20 re f'], 9: ['<< /Type /XObject /Subtype /Form /BBox [0 0 20 20] >>', ''],
      20: box('/FT /Tx /T (a=b) /V (Old name) /DA (/Helv 12 Tf 0 g)', 620), 21: box(`/FT /Btn /T (agree) /V /Off /AS /Off ${states('Yes')}`, 580),
      22: box(`/FT /Btn /T (news) /V /Yes /AS /Yes ${states('Yes')}`, 540), 23: box('/FT /Ch /Ff 131072 /T (city) /Opt [(Oslo) [(BE) (Bergen)]] /DA (/Helv 12 Tf 0 g)', 500),
      24: box('/FT /Sig /T (signature)', 460), 25: '<< /FT /Btn /Ff 49152 /T (size) /V /Off /Kids [26 0 R 27 0 R] >>',
      26: box(`/FT /Btn /Parent 25 0 R /AS /Off ${states('Small')}`, 420), 27: box(`/FT /Btn /Parent 25 0 R /AS /Off ${states('Large')}`, 380),
    },
  });
}
