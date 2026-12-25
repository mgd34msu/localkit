// Office, OpenDocument and PDF files that hold a person's name in every place the usual programs write it to. Every private
// value contains "Zq", nothing else does, so a cleaned file must not contain these two letters anywhere.
import { deflateSync } from 'node:zlib';
import { PDFDocument, PDFName, PDFRawStream, PDFString } from 'pdf-lib';
import { BlobReader, BlobWriter, TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipReader, ZipWriter } from '@zip.js/zip.js';

const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const schema = 'http://schemas.openxmlformats.org';
const office = `${schema}/officeDocument/2006/relationships`;
const microsoft = 'http://schemas.microsoft.com/office';

// The smallest JPEG and PNG with the name of a person in their metadata
export const pixel = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==', 'base64');
export function jpegOf(name) {
  const comment = Buffer.from(name), size = Buffer.alloc(2);
  size.writeUInt16BE(comment.length + 2);
  return Buffer.concat([pixel.subarray(0, 2), Buffer.from([0xff, 0xfe]), size, comment, pixel.subarray(2)]);
}

// EXIF data with a position, given in degrees, and the smallest JPEG that holds it. South and west are negative.
export function gpsExif(latitude, longitude) {
  const data = Buffer.alloc(128);
  data.write('MM\0*\0\0\0\x08\0\x01', 0, 'latin1');
  const entry = (at, tag, type, count, value) => { data.writeUInt16BE(tag, at); data.writeUInt16BE(type, at + 2); data.writeUInt32BE(count, at + 4); if (typeof value === 'string') data.write(value, at + 8); else data.writeUInt32BE(value, at + 8); };
  entry(10, 0x8825, 4, 1, 26);
  data.writeUInt16BE(4, 26);
  entry(28, 1, 2, 2, latitude < 0 ? 'S' : 'N');
  entry(40, 2, 5, 3, 80);
  entry(52, 3, 2, 2, longitude < 0 ? 'W' : 'E');
  entry(64, 4, 5, 3, 104);
  for (const [at, value] of [[80, Math.abs(latitude)], [104, Math.abs(longitude)]]) {
    const whole = Math.floor(value), minutes = Math.floor((value - whole) * 60), seconds = Math.round(((value - whole) * 60 - minutes) * 6000000);
    [whole, 1, minutes, 1, seconds, 100000].forEach((number, i) => data.writeUInt32BE(number, at + i * 4));
  }
  return data;
}
export function gpsJpeg(latitude, longitude, picture = pixel) {
  const content = Buffer.concat([Buffer.from('Exif\0\0'), gpsExif(latitude, longitude)]), size = Buffer.alloc(2);
  size.writeUInt16BE(content.length + 2);
  return Buffer.concat([picture.subarray(0, 2), Buffer.from([0xff, 0xe1]), size, content, picture.subarray(2)]);
}

export async function zip(parts, options = {}) {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, extendedTimestamp: false, dataDescriptor: false, ...options });
  for (const [name, content] of Object.entries(parts)) await writer.add(name, typeof content === 'string' ? new TextReader(content) : new Uint8ArrayReader(content), name === 'mimetype' ? { level: 0 } : {});
  return Buffer.from(await writer.close());
}
// All parts of a ZIP as { name: Buffer }.
export async function unzip(bytes) {
  const reader = new ZipReader(new BlobReader(new Blob([bytes]))), parts = {};
  for (const entry of await reader.getEntries()) if (!entry.directory) parts[entry.filename] = Buffer.from(await (await entry.getData(new BlobWriter(), { useWebWorkers: false })).arrayBuffer());
  await reader.close();
  return parts;
}
// Names of all parts, also inside embedded documents, that contain a text as UTF-8 or UTF-16.
export async function partsWith(bytes, word) {
  const found = [], data = Buffer.from(bytes);
  if (data.subarray(0, 2).toString() !== 'PK') return data.includes(word) || data.includes(Buffer.from(word, 'utf16le')) ? ['(file)'] : [];
  for (const [name, part] of Object.entries(await unzip(data))) found.push(...(await partsWith(part, word)).map((inner) => (inner === '(file)' ? name : `${name}/${inner}`)));
  return found;
}

const rels = (...items) => `${head}<Relationships xmlns="${schema}/package/2006/relationships">${items.map(([type, target, external], i) => `<Relationship Id="rId${i + 1}" Type="${type.includes('/') ? type : `${office}/${type}`}" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;
const types = (items) => `${head}<Types xmlns="${schema}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="bin" ContentType="application/octet-stream"/><Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/><Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/>${Object.entries(items).map(([name, type]) => `<Override PartName="/${name}" ContentType="application/${type}+xml"/>`).join('')}</Types>`;
const wordType = 'vnd.openxmlformats-officedocument.wordprocessingml', sheetType = 'vnd.openxmlformats-officedocument.spreadsheetml', slideType = 'vnd.openxmlformats-officedocument.presentationml';
const properties = {
  'docProps/core.xml': `${head}<cp:coreProperties xmlns:cp="${schema}/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>Zq Title</dc:title><dc:creator>Zqada Author</dc:creator><cp:keywords>Zqkey</cp:keywords><cp:lastModifiedBy>Zqbob Editor</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">2024-05-01T10:00:00Z</dcterms:created></cp:coreProperties>`,
  'docProps/app.xml': `${head}<Properties xmlns="${schema}/officeDocument/2006/extended-properties"><Application>Microsoft Office Word</Application><Manager>Zqmax Manager</Manager><Company>Zqcorp &amp; Sons</Company></Properties>`,
  'docProps/custom.xml': `${head}<Properties xmlns="${schema}/officeDocument/2006/custom-properties" xmlns:vt="${schema}/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="Client"><vt:lpwstr>Zqclient</vt:lpwstr></property></Properties>`,
  'docProps/thumbnail.jpeg': jpegOf('Zqthumb'),
};
const propertyTypes = { 'docProps/core.xml': 'vnd.openxmlformats-package.core-properties', 'docProps/app.xml': 'vnd.openxmlformats-officedocument.extended-properties', 'docProps/custom.xml': 'vnd.openxmlformats-officedocument.custom-properties' };
const root = (main) => rels(['officeDocument', main], [`${schema}/package/2006/relationships/metadata/core-properties`, 'docProps/core.xml'], ['extended-properties', 'docProps/app.xml'], ['custom-properties', 'docProps/custom.xml'], [`${schema}/package/2006/relationships/metadata/thumbnail`, 'docProps/thumbnail.jpeg']);
const w = `xmlns:w="${schema}/wordprocessingml/2006/main" xmlns:r="${office}" xmlns:w14="${microsoft}/word/2010/wordml" xmlns:w15="${microsoft}/word/2012/wordml"`;

export const word = () => zip({
  '[Content_Types].xml': types({ 'word/document.xml': `${wordType}.document.main`, 'word/comments.xml': `${wordType}.comments`, 'word/settings.xml': `${wordType}.settings`, 'word/people.xml': `${wordType}.people`, ...propertyTypes }),
  '_rels/.rels': root('word/document.xml'), ...properties,
  'word/_rels/document.xml.rels': rels(['comments', 'comments.xml'], ['settings', 'settings.xml'], [`${microsoft}/2011/relationships/people`, 'people.xml'], ['printerSettings', 'printerSettings/printerSettings1.bin'], ['image', 'media/image1.jpeg'], ['package', 'embeddings/book.xlsx']),
  'word/document.xml': `${head}<w:document ${w}><w:body><w:p w:rsidR="00AB12CD" w:rsidRDefault="00AB12CD"><w:r><w:t xml:space="preserve">Visible text </w:t></w:r><w:commentRangeStart w:id="1"/><w:ins w:id="2" w:author="Zqcarl &quot;Q&quot; Reviewer" w:date="2024-05-02T10:00:00Z"><w:r><w:t>inserted</w:t></w:r></w:ins><w:del w:id="3" w:author='Zqdora Reviewer' w:date='2024-05-02T10:00:00Z'><w:r><w:delText>deleted</w:delText></w:r></w:del><w:commentRangeEnd w:id="1"/><w:r><w:commentReference w:id="1"/></w:r></w:p><w:sectPr w:rsidR="00AB12CD"><w:pgSz w:w="11906" w:h="16838"/><w:printerSettings r:id="rId4"/></w:sectPr></w:body></w:document>`,
  'word/comments.xml': `${head}<w:comments ${w}><w:comment w:id="1" w:author="Zqcarl &quot;Q&quot; Reviewer" w:date="2024-05-02T10:00:00Z" w:initials="Zq"><w:p><w:r><w:t>Please check this comment.</w:t></w:r></w:p></w:comment></w:comments>`,
  'word/people.xml': `${head}<w15:people ${w}><w15:person w15:author="Zqcarl &quot;Q&quot; Reviewer"><w15:presenceInfo w15:providerId="AD" w15:userId="S::zq@example.org::Zq"/></w15:person></w15:people>`,
  'word/settings.xml': `${head}<w:settings ${w}><w:attachedTemplate r:id="rId1"/><w:defaultTabStop w:val="708"/><w:rsids><w:rsidRoot w:val="00AB12CD"/><w:rsid w:val="00AB12CD"/></w:rsids><w15:docId w15:val="{11111111-2222-3333-4444-555555555555}"/></w:settings>`,
  'word/_rels/settings.xml.rels': rels(['attachedTemplate', 'file:///C:\\Users\\Zqada\\Templates\\Zq.dotx', true]),
  'word/printerSettings/printerSettings1.bin': Buffer.from('\\\\server\\Zqprinter', 'utf16le'),
  'word/media/image1.jpeg': jpegOf('Zqcamera'),
}, {}).then(async (bytes) => zip({ ...await unzip(bytes), 'word/embeddings/book.xlsx': await sheet() }));

const x = `xmlns="${schema}/spreadsheetml/2006/main" xmlns:r="${office}"`;
export const sheet = () => zip({
  '[Content_Types].xml': types({ 'xl/workbook.xml': `${sheetType}.sheet.main`, 'xl/worksheets/sheet1.xml': `${sheetType}.worksheet`, 'xl/comments1.xml': `${sheetType}.comments`, 'xl/persons/person.xml': 'vnd.ms-excel.person', 'xl/threadedComments/threadedComment1.xml': 'vnd.ms-excel.threadedcomments', ...propertyTypes }),
  '_rels/.rels': root('xl/workbook.xml'), ...properties,
  'xl/workbook.xml': `${head}<workbook ${x} xmlns:mc="${schema}/markup-compatibility/2006" xmlns:x15="${microsoft}/spreadsheetml/2010/11/main" mc:Ignorable="x15 xr"><fileSharing userName="Zqada Author" readOnlyRecommended="0"/><mc:AlternateContent><mc:Choice Requires="x15"><x15ac:absPath url="C:\\Users\\Zqada\\Documents\\" xmlns:x15ac="${microsoft}/spreadsheetml/2010/11/ac"/></mc:Choice></mc:AlternateContent><xr:revisionPtr revIDLastSave="0" documentId="8_{11111111-2222-3333-4444-555555555555}" xmlns:xr="${microsoft}/spreadsheetml/2014/revision"/><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`.replace('mc:Ignorable="x15 xr"', 'mc:Ignorable="x15"'),
  'xl/_rels/workbook.xml.rels': rels(['worksheet', 'worksheets/sheet1.xml'], [`${microsoft}/2017/10/relationships/person`, 'persons/person.xml']),
  'xl/worksheets/sheet1.xml': `${head}<worksheet ${x}><sheetData><row r="1"><c r="A1"><v>42</v></c><c r="B1"><f>A1*2</f><v>84</v></c></row></sheetData><pageSetup orientation="landscape" r:id="rId1"/><legacyDrawing r:id="rId3"/></worksheet>`,
  'xl/worksheets/_rels/sheet1.xml.rels': rels(['printerSettings', '../printerSettings/printerSettings1.bin'], ['comments', '../comments1.xml'], ['vmlDrawing', '../drawings/vmlDrawing1.vml'], [`${microsoft}/2017/10/relationships/threadedComment`, '../threadedComments/threadedComment1.xml']),
  'xl/drawings/vmlDrawing1.vml': '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"/><v:shape id="_x0000_s1025" type="#_x0000_t202" style="position:absolute;visibility:hidden"><x:ClientData ObjectType="Note"><x:Anchor>1,15,0,2,3,15,4,4</x:Anchor><x:Row>0</x:Row><x:Column>0</x:Column></x:ClientData></v:shape></xml>',
  'xl/comments1.xml': `${head}<comments ${x}><authors><author>Zqada Author</author><author>tc={11111111-2222-3333-4444-555555555555}</author></authors><commentList><comment ref="A1" authorId="0"><text><r><rPr><b/></rPr><t>Zqada Author:</t></r><r><t xml:space="preserve">\nVisible comment</t></r></text></comment></commentList></comments>`,
  'xl/persons/person.xml': `${head}<personList xmlns="${microsoft}/spreadsheetml/2018/threadedcomments"><person displayName="Zqada Author" id="{22222222-2222-3333-4444-555555555555}" userId="S::zqada@example.org::Zq" providerId="AD"/></personList>`,
  'xl/threadedComments/threadedComment1.xml': `${head}<ThreadedComments xmlns="${microsoft}/spreadsheetml/2018/threadedcomments"><threadedComment ref="B1" dT="2024-05-02T10:00:00.00" personId="{22222222-2222-3333-4444-555555555555}" id="{11111111-2222-3333-4444-555555555555}"><text>Visible thread</text></threadedComment></ThreadedComments>`,
  'xl/printerSettings/printerSettings1.bin': Buffer.from('\\\\server\\Zqprinter', 'utf16le'),
});

const p = `xmlns:a="${schema}/drawingml/2006/main" xmlns:r="${office}" xmlns:p="${schema}/presentationml/2006/main"`;
const emptyTree = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';
const colors = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const theme = `${head}<a:theme xmlns:a="${schema}/drawingml/2006/main" name="Office"><a:themeElements><a:clrScheme name="Office">${['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].map((name, i) => `<a:${name}><a:srgbClr val="${i === 1 ? 'FFFFFF' : '1F2A44'}"/></a:${name}>`).join('')}</a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${'<a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>'.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${'<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
export const slides = () => zip({
  '[Content_Types].xml': types({ 'ppt/presentation.xml': `${slideType}.presentation.main`, 'ppt/slideMasters/slideMaster1.xml': `${slideType}.slideMaster`, 'ppt/slideLayouts/slideLayout1.xml': `${slideType}.slideLayout`, 'ppt/slides/slide1.xml': `${slideType}.slide`, 'ppt/theme/theme1.xml': 'vnd.openxmlformats-officedocument.theme', 'ppt/commentAuthors.xml': `${slideType}.commentAuthors`, 'ppt/comments/comment1.xml': `${slideType}.comments`, 'ppt/changesInfos/changesInfo1.xml': 'vnd.ms-powerpoint.changesinfo', ...propertyTypes }),
  '_rels/.rels': root('ppt/presentation.xml'), ...properties,
  'ppt/presentation.xml': `${head}<p:presentation ${p}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  'ppt/_rels/presentation.xml.rels': rels(['slideMaster', 'slideMasters/slideMaster1.xml'], ['slide', 'slides/slide1.xml'], ['theme', 'theme/theme1.xml'], ['commentAuthors', 'commentAuthors.xml'], [`${microsoft}/2016/11/relationships/changesInfo`, 'changesInfos/changesInfo1.xml']),
  'ppt/theme/theme1.xml': theme,
  'ppt/slideMasters/slideMaster1.xml': `${head}<p:sldMaster ${p}><p:cSld>${emptyTree}</p:spTree></p:cSld>${colors}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
  'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels(['slideLayout', '../slideLayouts/slideLayout1.xml'], ['theme', '../theme/theme1.xml']),
  'ppt/slideLayouts/slideLayout1.xml': `${head}<p:sldLayout ${p} type="blank"><p:cSld name="Blank">${emptyTree}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
  'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels(['slideMaster', '../slideMasters/slideMaster1.xml']),
  'ppt/slides/slide1.xml': `${head}<p:sld ${p}><p:cSld>${emptyTree}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="914400" y="914400"/><a:ext cx="6000000" cy="900000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US" sz="3200"/><a:t>Visible slide</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
  'ppt/slides/_rels/slide1.xml.rels': rels(['slideLayout', '../slideLayouts/slideLayout1.xml'], ['comments', '../comments/comment1.xml']),
  'ppt/commentAuthors.xml': `${head}<p:cmAuthorLst ${p}><p:cmAuthor id="0" name="Zqeve Speaker" initials="Zq" lastIdx="1" clrIdx="0"/></p:cmAuthorLst>`,
  'ppt/comments/comment1.xml': `${head}<p:cmLst ${p}><p:cm authorId="0" dt="2024-05-02T10:00:00.000" idx="1"><p:pos x="10" y="10"/><p:text>Visible remark</p:text></p:cm></p:cmLst>`,
  'ppt/changesInfos/changesInfo1.xml': `${head}<pc:chgInfo xmlns:pc="${microsoft}/powerpoint/2013/main/command"><pc:docChgLst><pc:chgData name="Zqeve Speaker" userId="Zq" providerId="ADAL"/></pc:docChgLst></pc:chgInfo>`,
});

const ns = ['office', 'text', 'table', 'style', 'meta', 'config', 'manifest'].map((name) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`).join(' ') + ' xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0" xmlns:officeooo="http://openoffice.org/2009/office"';
export const openText = () => zip({
  mimetype: 'application/vnd.oasis.opendocument.text',
  'content.xml': `${head}<office:document-content ${ns} office:version="1.3"><office:body><office:text><text:tracked-changes><text:changed-region xml:id="ct1" text:id="ct1"><text:insertion><office:change-info><dc:creator>Zqcarl Reviewer</dc:creator><dc:date>2024-05-02T10:00:00</dc:date></office:change-info></text:insertion></text:changed-region></text:tracked-changes><text:p officeooo:rsid="0012ab34">Visible text<office:annotation office:name="1"><dc:creator>Zqdora Reviewer</dc:creator><dc:date>2024-05-02T10:00:00</dc:date><meta:creator-initials>Zq</meta:creator-initials><text:p>Visible comment</text:p></office:annotation><text:change-start text:change-id="ct1"/> inserted<text:change-end text:change-id="ct1"/></text:p></office:text></office:body></office:document-content>`,
  'meta.xml': `${head}<office:document-meta ${ns} office:version="1.3"><office:meta><meta:initial-creator>Zqada Author</meta:initial-creator><dc:creator>Zqbob Editor</dc:creator><dc:title>Zq Title</dc:title><meta:user-defined meta:name="Client">Zqclient</meta:user-defined></office:meta></office:document-meta>`,
  'settings.xml': `${head}<office:document-settings ${ns} office:version="1.3"><office:settings><config:config-item-set config:name="ooo:configuration-settings"><config:config-item config:name="PrinterName" config:type="string">Zqprinter</config:config-item><config:config-item config:name="PrinterSetup" config:type="base64Binary">WnFwcmludGVy</config:config-item></config:config-item-set></office:settings></office:document-settings>`,
  'styles.xml': `${head}<office:document-styles ${ns} office:version="1.3"><office:styles/></office:document-styles>`,
  'Thumbnails/thumbnail.png': jpegOf('Zqthumb'),
  'Pictures/photo.jpg': jpegOf('Zqcamera'),
  'META-INF/manifest.xml': `${head}<manifest:manifest ${ns} manifest:version="1.3">${[['/', 'application/vnd.oasis.opendocument.text'], ['content.xml', 'text/xml'], ['meta.xml', 'text/xml'], ['settings.xml', 'text/xml'], ['styles.xml', 'text/xml'], ['Thumbnails/thumbnail.png', 'image/png'], ['Pictures/photo.jpg', 'image/jpeg']].map(([path, type]) => `<manifest:file-entry manifest:full-path="${path}" manifest:media-type="${type}"/>`).join('')}</manifest:manifest>`,
});

// A PDF with the name in its information, XMP metadata, a comment, a picture and the private data of a program.
export async function paper() {
  const document = await PDFDocument.create(), { context, catalog } = document;
  const page = document.addPage([300, 200]);
  page.drawText('Visible page', { x: 40, y: 120, size: 20 });
  document.setTitle('Zq Title');
  document.setAuthor('Zqada Author');
  const xmp = Buffer.from('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Zqada Author</dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>');
  catalog.set(PDFName.of('Metadata'), context.register(PDFRawStream.of(context.obj({ Type: 'Metadata', Subtype: 'XML', Length: xmp.length }), xmp)));
  const image = await document.embedJpg(Uint8Array.from(jpegOf('Zqcamera')));
  page.drawImage(image, { x: 40, y: 40, width: 40, height: 40 });
  const packed = deflateSync(Buffer.from('Zqprivate'));
  page.node.set(PDFName.of('PieceInfo'), context.obj({ Program: { Private: context.register(PDFRawStream.of(context.obj({ Filter: 'FlateDecode', Length: packed.length }), packed)), LastModified: PDFString.of('D:20240502') } }));
  page.node.set(PDFName.of('Annots'), context.obj([context.register(context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [200, 150, 220, 170], T: PDFString.of('Zqcarl Reviewer'), Contents: PDFString.of('Visible remark'), M: PDFString.of('D:20240502100000Z') }))]));
  return Buffer.from(await document.save());
}
export const samples = { 'letter.docx': word, 'numbers.xlsx': sheet, 'talk.pptx': slides, 'note.odt': openText, 'paper.pdf': paper };
