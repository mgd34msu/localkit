// Takes metadata out of Office, OpenDocument and PDF files. No page access.
//
//   cleanPdf(bytes, unlock, { keepDrawing })   -> { bytes, removed, left }. unlock() opens a file with restrictions, such as
//                        openFile() of pdf-open.js. With keepDrawing, the data that other programs keep in the file stay, because the
//                        drawing in an Illustrator file cannot be edited without them.
//   cleanOffice(bytes)   -> { bytes, removed, left }, or null when the ZIP holds no Office or OpenDocument file
//
// `removed` and `left` are lists of plain words, what is gone and what may still tell something about a person. Everything in
// `removed` is out of the finished file, not only hidden. Text, comments and notes stay, but without the names of their authors.
import { removeImageMetadata } from '../image-metadata.js';
import { isPdf } from './file-routing.js';

const NOBODY = 'Author'; // Word uses the same name when it removes personal information.
const plural = (count, noun, more = noun + 's') => `${count} ${count === 1 ? noun : more}`;
const isWebImage = bytes => bytes[0] === 0xff && bytes[1] === 0xd8 || bytes[0] === 0x89 && bytes[1] === 0x50 || bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45;
async function cleanImage(bytes) {
  const { blob, removed } = await removeImageMetadata(new Blob([bytes]));
  return removed ? new Uint8Array(await blob.arrayBuffer()) : null;
}

// ---- XML as text, so that everything else stays as it was written ----

const COMMENT = String.raw`<!--[\s\S]*?-->`, DATA = String.raw`<!\[CDATA\[[\s\S]*?\]\]>`, TAG = String.raw`<([A-Za-z_][\w.:-]*)(?![\w.:-])((?:[^<>"']|"[^"]*"|'[^']*')*)>`;
// Calls change(tag, element, attributes) for every tag, comment and piece of raw text, and puts what it returns in their place.
// Where no more comments end, their beginnings are not looked at: each one would search the rest of the text for its end.
function replaceTags(xml, change) {
  const unclosed = (begin, end) => { const at = xml.indexOf(begin, Math.max(0, xml.lastIndexOf(end) - begin.length + 1)); return at < 0 ? xml.length : at; };
  const comments = unclosed('<!--', '-->'), data = unclosed('<![CDATA[', ']]>'), stops = [...new Set([0, comments, data, xml.length])].sort((a, b) => a - b);
  return stops.slice(1).map((stop, i) => {
    const pattern = [stop <= comments && COMMENT, stop <= data && DATA, TAG].filter(Boolean).join('|');
    return xml.slice(stops[i], stop).replace(new RegExp(pattern, 'g'), change);
  }).join('');
}
const ATTRIBUTE = /(?<!\s)(\s+)([\w.:-]+)(\s*=\s*)("[^"]*"|'[^']*')/g;
const local = name => name.slice(name.indexOf(':') + 1);
const unescape = value => value.replace(/&(?:amp|lt|gt|quot|apos|#(\d{1,7})|#x([\da-fA-F]{1,6}));/g, (all, dec, hex) => {
  if (!dec && !hex) return { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" }[all];
  const code = parseInt(dec || hex, dec ? 10 : 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : all;
});
// Calls change(attribute, value, element) with names without their prefix. It returns the new value, null to leave the attribute
// out, or undefined to keep it.
const editAttributes = (xml, change) => replaceTags(xml, (tag, element, attributes) => (element && attributes ? '<' + element + attributes.replace(ATTRIBUTE, (all, space, name, sign, value) => {
  const next = change(local(name), unescape(value.slice(1, -1)), local(element), name);
  return next === undefined ? all : next === null ? '' : `${space}${name}${sign}"${next}"`;
}) + '>' : tag));
// Elements by their name without the prefix. They must not contain another element of the same name.
function* elementsOf(xml, names) {
  const start = new RegExp(`<((?:[\\w.-]+:)?(?:${names}))(?=[\\s/>])((?:[^<>"']|"[^"]*"|'[^']*')*?)(/?)>`, 'g'), ends = new Map();
  for (const match of xml.matchAll(/<\/([\w.-]+(?::[\w.-]+)?)\s*>/g)) { if (!ends.has(match[1])) ends.set(match[1], []); ends.get(match[1]).push(match); }
  for (const list of ends.values()) list.reverse();
  for (let match; (match = start.exec(xml));) {
    const [tag, name, attributes, single] = match, { index } = match, inside = index + tag.length, list = ends.get(name) ?? [];
    while (list.at(-1)?.index < inside) list.pop();
    const end = single ? undefined : list.at(-1);
    if (!single && !end) { start.lastIndex = index + 1; continue; }
    if (end) start.lastIndex = end.index + end[0].length;
    yield { index, all: xml.slice(index, start.lastIndex), name, attributes, content: end && xml.slice(inside, end.index) };
  }
}
function replaceElements(xml, names, change) {
  let out = '', from = 0;
  for (const { index, all, name, attributes, content } of elementsOf(xml, names)) { out += xml.slice(from, index) + change(all, name, attributes, content); from = index + all.length; }
  return out + xml.slice(from);
}
const removeElements = (xml, names) => replaceElements(xml, names, () => '');
const editContents = (xml, names, change) => replaceElements(xml, names, (all, name, attributes, content = '') => {
  const next = change(content, local(name));
  return next === undefined ? all : `<${name}${attributes}>${next}</${name}>`;
});
const contentsOf = (xml, names) => [...elementsOf(xml, names)].map(({ content = '' }) => unescape(content.replace(/<[^<>]*>/g, '')).trim());
const attributesOf = attributes => Object.fromEntries([...attributes.matchAll(ATTRIBUTE)].map(([, , name, , value]) => [local(name), unescape(value.slice(1, -1))]));

function readXml(bytes) {
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : '';
  const xml = new TextDecoder(wide || 'utf-8').decode(bytes);
  return wide ? xml.replace(/^(<\?xml[^>]*encoding=["'])[^"']*/, '$1UTF-8') : xml;
}

// ---- The ZIP around it ----

async function readParts(bytes) {
  const { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new Uint8ArrayReader(bytes));
  try {
    const parts = new Map(), stored = new Set();
    const entries = (await reader.getEntries().catch(() => { throw new Error('The file could not be read. It may be damaged.'); })).filter(entry => !entry.directory);
    const names = new Set(entries.map(entry => entry.filename));
    if (!names.has('[Content_Types].xml') && !names.has('mimetype')) return null;
    for (const entry of entries) {
      if (entry.encrypted) throw new Error('The file is protected with a password. Remove the password first.');
      parts.set(entry.filename, await entry.getData(new Uint8ArrayWriter()));
      if (!entry.compressionMethod) stored.add(entry.filename);
    }
    return { parts, stored };
  } finally { await reader.close(); }
}
// "mimetype" has to come first and uncompressed, so that the type can be recognised.
async function writeParts({ parts, stored }) {
  const { ZipWriter, Uint8ArrayReader, Uint8ArrayWriter } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new Uint8ArrayWriter(), { extendedTimestamp: false, dataDescriptor: false, lastModDate: new Date(1980, 0, 1) });
  const names = [...parts.keys()].sort((a, b) => Number(b === 'mimetype') - Number(a === 'mimetype'));
  for (const name of names) await writer.add(name, new Uint8ArrayReader(parts.get(name)), name === 'mimetype' || stored.has(name) ? { level: 0 } : {});
  return writer.close();
}

// ---- Shared by both kinds of Office files ----

// Collects what was removed and which names to look for afterwards.
function report() {
  const removed = new Set(), left = new Set(), people = new Set();
  return {
    removed, left, people,
    person(...names) { for (const name of names) if (name && name.trim() && name !== NOBODY) { people.add(name.trim()); removed.add('names of authors and reviewers'); } },
  };
}
// Pictures and whole documents inside the file.
async function cleanInside(parts, { removed, left }) {
  let others = 0;
  for (const [name, bytes] of parts) {
    if (isWebImage(bytes)) {
      try {
        const clean = await cleanImage(bytes);
        if (clean) { parts.set(name, clean); removed.add('metadata of pictures'); }
      } catch { others++; }
    } else if (isPdf(bytes) || /\.(?:gif|tiff?|heic|avif|jp2|bmp|ico|psd|ai|wdp|jxr|svgz?|emf|emz|wmf|wmz|eps|pdf|mp4|mov|m4v|m4a|mp3|wmv|wma|avi|webm|mkv|ogg|wav|flac)$/i.test(name)) others++;
    else if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes.length > 100) {
      try {
        const inner = await cleanOffice(bytes);
        if (!inner) { left.add('an embedded file'); continue; }
        parts.set(name, inner.bytes);
        inner.removed.forEach(item => removed.add(item));
        inner.left.forEach(item => left.add(item));
      } catch { left.add('an embedded file that could not be read'); }
    } else if (bytes[0] === 0xd0 && bytes[1] === 0xcf && !/vbaProject/i.test(name)) left.add('an embedded object');
    else if (/(?:^|\/)(?:media|Pictures)\//i.test(name) && bytes.length) others++;
  }
  if (others) left.add(`metadata of ${others === 1 ? '1 picture or media file' : `${others} pictures or media files`} in another format`);
}
const isXml = name => /\.(?:xml|rels|vml|rdf)$/i.test(name);
// Says where a removed name can still be read, for example because somebody wrote it into the text.
function searchNames(parts, { people, left }) {
  const wanted = [...people].filter(name => name.length > 2);
  const paths = /[A-Za-z]:\\(?:Users|Documents and Settings)\\|file:\/\/\/|\/(?:Users|home)\/\w/;
  const places = new Map();
  let folders = false;
  for (const [name, bytes] of parts) {
    let text;
    if (isXml(name) || /\.svg$/i.test(name)) {
      const xml = readXml(bytes), values = [];
      replaceTags(xml, (tag, element, attributes) => { if (element) for (const [, , key, , value] of attributes.matchAll(ATTRIBUTE)) if (!key.startsWith('xmlns')) values.push(value.slice(1, -1)); return tag; });
      const written = values.filter(value => !/^https?:\/\/(?:schemas|www\.w3)/.test(value)).join('\n');
      if (paths.test(written)) folders = true;
      text = unescape(xml.replace(/<(?:[^<>"']|"[^"]*"|'[^']*')*>/g, '') + '\n' + written);
    } else if (/\.bin$/i.test(name)) text = new TextDecoder('latin1').decode(bytes) + new TextDecoder('utf-16le').decode(bytes);
    else continue;
    for (const person of wanted) if (text.includes(person)) places.set(person, [...places.get(person) || [], name]);
  }
  for (const [person, names] of places) left.add(`“${person}” in ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${plural(names.length - 3, 'more part')}` : ''}`);
  if (folders) left.add('links or paths to folders on a computer');
}

// ---- Word, Excel and PowerPoint ----

const EMPTY = {
  core: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"/>',
  app: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"/>',
};
const relsOf = part => part.replace(/(?<![^/])([^/]*)$/, '_rels/$1.rels');
function resolve(owner, target) {
  if (target.startsWith('/')) return target.slice(1);
  const path = owner.split('/').slice(0, -1);
  for (const step of target.split('/')) if (step === '..') path.pop(); else if (step !== '.') path.push(step);
  return path.join('/');
}

async function cleanOoxml(parts) {
  const notes = report(), { removed, left, person } = notes, encoder = new TextEncoder();
  const read = name => readXml(parts.get(name));
  const write = (name, xml) => parts.set(name, encoder.encode(xml));
  // Every link between two parts, as { owner, id, type, target }.
  const links = [];
  for (const name of parts.keys()) {
    if (!name.endsWith('.rels')) continue;
    const owner = name.replace(/_rels\/([^/]*)\.rels$/, '$1');
    for (const { attributes } of elementsOf(read(name), 'Relationship')) {
      const { Id: id, Type: type = '', Target: target = '', TargetMode: mode } = attributesOf(attributes);
      links.push({ owner, id, type: type.split('/').at(-1), target: mode === 'External' ? null : resolve(owner, target) });
    }
  }
  const dropLinks = test => {
    for (const name of [...parts.keys()].filter(name => name.endsWith('.rels'))) {
      const owner = name.replace(/_rels\/([^/]*)\.rels$/, '$1');
      const gone = new Set(links.filter(link => link.owner === owner && test(link)).map(link => link.id));
      if (gone.size) write(name, replaceElements(read(name), 'Relationship', (all, element, attributes) => (gone.has(attributesOf(attributes).Id) ? '' : all)));
    }
  };
  const drop = (test, words) => {
    const gone = new Set([...parts.keys()].filter(name => test(name, links.filter(link => link.target === name).map(link => link.type))));
    if (!gone.size) return gone;
    for (const name of gone) { parts.delete(name); parts.delete(relsOf(name)); }
    dropLinks(link => gone.has(link.target));
    write('[Content_Types].xml', replaceElements(read('[Content_Types].xml'), 'Override', (all, element, attributes) => (gone.has(attributesOf(attributes).PartName?.slice(1)) ? '' : all)));
    if (words) removed.add(words);
    return gone;
  };

  // Properties of the file
  for (const name of [...parts.keys()]) {
    const types = links.filter(link => link.target === name).map(link => link.type);
    const kind = types.includes('core-properties') || /^docProps\/core\.xml$/i.test(name) ? 'core' : types.includes('extended-properties') || /^docProps\/app\.xml$/i.test(name) ? 'app' : '';
    if (!kind) continue;
    const xml = read(name);
    person(...contentsOf(xml, 'creator|lastModifiedBy|Manager|Company'));
    write(name, EMPTY[kind]);
    removed.add('file properties');
  }
  drop((name, types) => types.includes('custom-properties') || /^docProps\/custom\.xml$/i.test(name), 'custom properties');
  drop((name, types) => types.includes('thumbnail') || /^docProps\/thumbnail\./i.test(name), 'preview picture');
  if (drop((name, types) => name.startsWith('_xmlsignatures/') || types.includes('origin')).size) removed.add('digital signature, because it is valid only for the original file');
  drop(name => /^ppt\/(?:changesInfos\/|revisionInfo\.xml$)/.test(name), 'editing history');

  // Printer settings hold the name of the printer. The part that uses them points to them by number.
  const printers = new Map();
  for (const { owner, id, type } of links) if (type === 'printerSettings') printers.set(owner, (printers.get(owner) || new Set()).add(id));
  for (const [owner, ids] of printers) if (parts.has(owner)) write(owner, editAttributes(removeElements(read(owner), 'printerSettings'), (name, value, element, full) => (element === 'pageSetup' && name === 'id' && full.includes(':') && ids.has(value) ? null : undefined)));
  drop((name, types) => types.includes('printerSettings') || /\/printerSettings\d*\.bin$/i.test(name), 'printer settings');

  // The template a document was made from often lies in a user's folder.
  if (parts.has('word/settings.xml')) {
    let xml = read('word/settings.xml');
    const before = xml;
    if (links.some(link => link.type === 'attachedTemplate')) { dropLinks(link => link.type === 'attachedTemplate'); removed.add('path of the template'); }
    xml = removeElements(xml, 'attachedTemplate|rsids|docId');
    if (xml !== before) write('word/settings.xml', xml);
    if (/<(?:\w+:)?mailMerge[\s>]/.test(xml)) left.add('the source of a mail merge');
    if (/<(?:\w+:)?docVar[\s>]/.test(xml)) left.add('document variables');
  }

  let comments = 0, changes = 0, slideNotes = 0;
  for (const name of [...parts.keys()]) {
    if (!isXml(name) || name.endsWith('.rels') || name === '[Content_Types].xml') continue;
    const before = read(name);
    let xml = before;
    if (name.startsWith('word/')) {
      if (name.endsWith('/people.xml')) { for (const { attributes } of elementsOf(xml, 'person')) person(attributesOf(attributes).author); xml = removeElements(xml, 'person'); }
      if (/comments(?<!comments[^/]*?comments)[^/]*\.xml$/.test(name)) comments += [...xml.matchAll(/<(?:\w+:)?comment\s/g)].length;
      changes += [...xml.matchAll(/<(?:\w+:)?(?:ins|del|moveFrom|moveTo|[rp]PrChange|sectPrChange|tbl(?:Pr|Grid)Change|t[cr]PrChange)\s(?=[^<>]*author)/g)].length;
      xml = editAttributes(xml, (attribute, value, element, full) => {
        if (attribute === 'author') { person(value); return NOBODY; }
        if (attribute === 'initials') return NOBODY[0];
        if (attribute === 'date' && full !== 'date' || attribute === 'dateUtc') { removed.add('dates of comments and changes'); return null; }
        return /^rsid/.test(attribute) && full !== attribute ? null : undefined;
      });
    } else if (name.startsWith('xl/')) {
      if (/<(?:\w+:)?authors[\s>]/.test(xml)) {
        const authors = contentsOf(xml, 'author').filter(author => author && !author.startsWith('tc='));
        person(...authors);
        comments += [...xml.matchAll(/<(?:\w+:)?comment\s/g)].length;
        // "tc=…" links a comment to its thread. Excel starts older comments with the name of the author.
        xml = editContents(xml, 'author', value => (value.startsWith('tc=') ? undefined : NOBODY));
        xml = xml.replace(/(<(?:\w+:)?t(?:\s[^<>]*)?>)([^<]*?):/g, (all, open, start) => (authors.includes(unescape(start).trim()) ? `${open}${NOBODY}:` : all));
      }
      if (/^xl\/threadedComments\//i.test(name)) xml = editAttributes(xml, attribute => (attribute === 'dT' ? null : undefined));
      if (/^xl\/persons\//i.test(name)) xml = editAttributes(xml, (attribute, value, element) => {
        if (element !== 'person') return undefined;
        if (attribute === 'displayName' || attribute === 'userId') person(value);
        return { displayName: NOBODY, userId: NOBODY, providerId: 'None' }[attribute];
      });
      if (/^xl\/revisions\//i.test(name)) xml = editAttributes(xml, (attribute, value, element) => {
        if (attribute === 'userName' || element === 'userInfo' && attribute === 'name') { person(value); return NOBODY; }
        return attribute === 'dateTime' ? '2000-01-01T00:00:00Z' : undefined;
      });
      if (/^xl\/workbook\.xml$/i.test(name)) {
        xml = replaceElements(xml, 'AlternateContent', all => { if (!/<(?:\w+:)?absPath\s/.test(all)) return all; removed.add('folder of the file'); return ''; });
        xml = removeElements(xml, 'absPath|revisionPtr');
        xml = editAttributes(xml, (attribute, value, element) => { if (element !== 'fileSharing' || attribute !== 'userName') return undefined; person(value); return null; });
      }
      if (/pivotCacheDefinition\d*\.xml$/i.test(name)) xml = editAttributes(xml, (attribute, value) => {
        if (attribute === 'refreshedBy') person(value);
        return /^refreshed(?:By|Date|DateIso)$/.test(attribute) ? null : undefined;
      });
    } else if (name.startsWith('ppt/')) {
      if (/^ppt\/(?:commentAuthors|authors)\.xml$/i.test(name)) xml = editAttributes(xml, (attribute, value, element) => {
        if (!/^(?:cmAuthor|author)$/.test(element)) return undefined;
        if (attribute === 'name') person(value);
        return { name: NOBODY, initials: NOBODY[0], userId: NOBODY, providerId: 'None' }[attribute];
      });
      if (/^ppt\/comments\//i.test(name)) {
        comments += [...xml.matchAll(/<(?:\w+:)?cm\s/g)].length;
        xml = editAttributes(xml, attribute => (attribute === 'dt' ? null : attribute === 'created' ? '2000-01-01T00:00:00.000' : undefined));
      }
      if (/^ppt\/notesSlides\//i.test(name) && contentsOf(xml, 't').some(words => /\p{L}/u.test(words))) slideNotes++;
    }
    if (xml !== before) write(name, xml);
  }
  if (comments) left.add(`text of ${plural(comments, 'comment')}`);
  if (changes) left.add(`${plural(changes, 'tracked change')}`);
  if (slideNotes) left.add(`speaker notes of ${plural(slideNotes, 'slide')}`);
  const has = pattern => [...parts.keys()].some(name => pattern.test(name));
  if (has(/^customXml\/item\d*\.xml$/i)) left.add('custom XML data');
  if (has(/vbaProject\.bin$/i)) left.add('macros');
  if (has(/^docMetadata\//i)) left.add('sensitivity label');
  if (has(/^xl\/connections\.xml$/i)) left.add('data connections');
  if (has(/^xl\/externalLinks\//i)) left.add('links to other workbooks');
  if (has(/^ppt\/tags\//i)) left.add('tags of other programs');
  return notes;
}

// ---- OpenDocument ----

const emptyMeta = version => `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="${version}"><office:meta/></office:document-meta>`;
async function cleanOdf(parts) {
  const notes = report(), { removed, left, person } = notes, encoder = new TextEncoder(), manifest = 'META-INF/manifest.xml';
  const read = name => readXml(parts.get(name));
  if (parts.has(manifest) && /<(?:[\w.-]+:)?encryption-data[\s/>]/.test(read(manifest))) throw new Error('The file is protected with a password. Remove the password first.');
  const gone = new Set([...parts.keys()].filter(name => /(?:^|\/)Thumbnails\//.test(name) || /^META-INF\/(?=\w*signatures)\w+\.xml$/i.test(name)));
  for (const name of gone) { parts.delete(name); removed.add(name.startsWith('META-INF') ? 'digital signature, because it is valid only for the original file' : 'preview picture'); }
  if (gone.size && parts.has(manifest)) parts.set(manifest, encoder.encode(replaceElements(read(manifest), 'file-entry', (all, element, attributes) => {
    const path = attributesOf(attributes)['full-path'];
    return gone.has(path) || path === 'Thumbnails/' ? '' : all;
  })));
  let comments = 0, changes = 0;
  for (const name of [...parts.keys()]) {
    if (!name.endsWith('.xml') || name === manifest) continue;
    const before = read(name);
    let xml = before;
    if (/(?:^|\/)meta\.xml$/.test(name)) {
      person(...contentsOf(xml, 'creator|initial-creator|printed-by'));
      xml = emptyMeta(xml.match(/office:version="([\d.]+)"/)?.[1] || '1.2');
      removed.add('file properties');
    } else if (/(?:^|\/)(?:content|styles)\.xml$/.test(name)) {
      comments += [...xml.matchAll(/<(?:office|officeooo|loext):annotation[\s>]/g)].length;
      changes += [...xml.matchAll(/<(?:text|table):(?:changed-region|cell-content-change|insertion|deletion|movement)\s(?=[^<>]*:id=)/g)].length;
      xml = xml.replace(/<(dc:creator)>([^<]*)<\/\1>/g, (all, element, value) => { person(unescape(value)); return `<${element}>${NOBODY}</${element}>`; })
        .replace(/<((?:meta|loext):(?:creator|sender)-initials)>[^<]*<\/\1>/g, `<$1>${NOBODY[0]}</$1>`)
        .replace(/<dc:date>[^<]*<\/dc:date>/g, () => { removed.add('dates of comments and changes'); return '<dc:date>2000-01-01T00:00:00</dc:date>'; });
      // Comments from Excel start with the name of their author.
      xml = xml.replace(/<office:annotation[\s>](?<!<office:annotation[\s>](?:(?!<\/office:annotation>)[\s\S])*?<office:annotation[\s>])[\s\S]*?<\/office:annotation>/g, note => note.replace(/>([^<>]+):(?=<)/g, (all, start) => (notes.people.has(unescape(start).trim()) ? `>${NOBODY}:` : all)));
      xml = editAttributes(xml, (attribute, value, element, full) => {
        if (attribute === 'display-name' && /^persons?$/.test(element) || full === 'loext:user-id') person(value);
        if (/^loext:(?:display-name|user-id)$/.test(full)) return NOBODY;
        return full === 'loext:provider-id' ? 'None' : /^officeooo:(?:paragraph-)?rsid$/.test(full) ? null : undefined;
      });
    } else if (/(?:^|\/)settings\.xml$/.test(name)) {
      xml = xml.replace(/(<config:config-item(?=\s[^<>]*>[^<]*<)\s[^<>]*config:name="(PrinterName|PrinterSetup|CurrentDatabaseDataSource|Rsid|RsidRoot|EmbeddedDatabaseName)"[^<>]*>)([^<]*)(?=<)/g, (all, open, key, value) => {
        if (!value) return all;
        if (key.startsWith('Printer')) removed.add('printer settings');
        return open + (key.startsWith('Rsid') ? '0' : '');
      });
    }
    if (xml !== before) parts.set(name, encoder.encode(xml));
  }
  if (comments) left.add(`text of ${plural(comments, 'comment')}`);
  if (changes) left.add(plural(changes, 'tracked change'));
  const has = pattern => [...parts.keys()].some(name => pattern.test(name));
  if (has(/^(?:Basic|Scripts)\//)) left.add('macros');
  if (has(/^Versions\/|^VersionList\.xml$/)) left.add('older versions of the document');
  return notes;
}

export async function cleanOffice(bytes) {
  const found = await readParts(bytes);
  if (!found) return null;
  const { parts } = found, isOdf = parts.has('mimetype');
  if (isOdf && !/^application\/vnd\.(?:oasis\.opendocument|sun\.xml)\./.test(new TextDecoder().decode(parts.get('mimetype')).trim())) return null;
  if (!isOdf && !parts.has('_rels/.rels')) return null;
  const notes = await (isOdf ? cleanOdf : cleanOoxml)(parts);
  await cleanInside(parts, notes);
  searchNames(parts, notes);
  return { bytes: await writeParts(found), removed: [...notes.removed], left: [...notes.left] };
}

// ---- PDF ----

export async function cleanPdf(bytes, unlock, { keepDrawing = false } = {}) {
  const [{ eachDictionary, metadataTest, openPdf, removeMetadata }, lib] = await Promise.all([import('./pdf-pages.js'), import('pdf-lib')]);
  const { PDFName, PDFDict, PDFArray, PDFRawStream, PDFString, PDFHexString } = lib;
  let document, restricted = false;
  try { document = await openPdf(bytes); document.getPages(); } catch (error) {
    if (!/is encrypted/.test(error.message)) throw new Error('The PDF could not be read. It may be damaged.');
    const locked = new Error('The PDF is protected with a password. Remove the password first, for example with Unlock PDF.');
    if (!unlock) throw locked;
    document = await unlock().catch(problem => { throw problem.password ? locked : problem; });
    restricted = true;
  }
  const { context, catalog } = document, notes = report(), { removed, left, person } = notes;
  const key = name => PDFName.of(name), read = (dict, name) => context.lookup(dict?.get?.(key(name)));
  const plain = value => (value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : '');
  const dictOf = object => (object instanceof PDFDict ? object : object?.dict instanceof PDFDict ? object.dict : null);

  if (restricted) removed.add('restrictions on editing and printing');
  const info = context.lookup(context.trailerInfo.Info);
  if (info instanceof PDFDict && info.entries().length) removed.add('document information');
  person(plain(read(info, 'Author')));
  // XMP metadata can also belong to a page or a picture. "PieceInfo" is what other programs keep to edit the file again.
  const programs = new Set(), isMetadata = await metadataTest(document);
  await eachDictionary(document, (dict, object) => {
    const pieces = read(dict, 'PieceInfo');
    if (isMetadata(dict, object)) removed.add('XMP metadata');
    if (pieces instanceof PDFDict) for (const name of pieces.keys()) programs.add(name.decodeText());
  });
  const editing = programs.size && `data that ${[...programs].join(', ')} stored to edit the file again`;
  if (editing) (keepDrawing ? left : removed).add(editing);
  const inFront = String.fromCharCode(...bytes.subarray(0, 1032)).search(/%PDF-\d/);
  if (inFront > 0) removed.add(`${plural(inFront, 'byte')} in front of the PDF`);

  // Comments and drawings name their author. In a form field the same entry is the name of the field.
  let comments = 0, signatures = 0, dates = 0;
  for (const page of document.getPages()) for (const item of read(page.node, 'Annots')?.asArray?.() || []) {
    const note = context.lookup(item);
    if (!(note instanceof PDFDict)) continue;
    const kind = read(note, 'Subtype'), isField = kind === key('Widget');
    if (!isField && note.has(key('T'))) { person(plain(read(note, 'T'))); note.delete(key('T')); }
    if (!isField && ![key('Link'), key('Popup')].includes(kind)) comments++;
    for (const name of ['CreationDate', 'M']) if (note.has(key(name))) { note.delete(key(name)); dates++; }
  }
  if (dates) removed.add('dates of comments and changes');
  let pictures = 0, others = 0;
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    const dict = dictOf(object);
    if (!dict) continue;
    const value = read(dict, 'V');
    if (read(dict, 'FT') === key('Sig') || value instanceof PDFDict && value.has(key('ByteRange'))) {
      if (value) { person(plain(read(value, 'Name'))); signatures++; dict.delete(key('V')); }
    }
    if (!(object instanceof PDFRawStream) || read(dict, 'Subtype') !== key('Image')) continue;
    const filter = read(dict, 'Filter'), filters = filter instanceof PDFArray ? filter.asArray().map(item => context.lookup(item)) : [filter];
    if (filters.at(-1) === key('JPXDecode') || filters.length > 1 && filters.at(-1) === key('DCTDecode')) { others++; continue; }
    if (filters[0] !== key('DCTDecode')) continue;
    try {
      const clean = await cleanImage(object.contents);
      if (clean) { context.assign(ref, PDFRawStream.of(dict, clean)); pictures++; }
    } catch { others++; }
  }
  if (pictures) removed.add('metadata of pictures');
  if (others) left.add(`metadata of ${plural(others, 'picture')} in another format`);
  if (signatures) {
    for (const name of ['Perms', 'DSS']) catalog.delete(key(name));
    const form = read(catalog, 'AcroForm');
    form?.delete?.(key('SigFlags'));
    removed.add('digital signature, because it is valid only for the original file');
    left.add('signature fields');
  }
  // The threads stand in a list. Links and the parts on the pages refer to them as well, but only the first part has to name its thread,
  // so the parts are followed from one to the next. A link can also name a thread by its title, which is taken out: it gets the thread itself.
  const listed = read(catalog, 'Threads')?.asArray?.() || [], threads = new Set(listed.map(item => context.lookup(item))), parts = new Set();
  const follow = (object, thread) => {
    for (let part = context.lookup(object); part instanceof PDFDict && !parts.has(part); part = read(part, 'N')) { parts.add(part); threads.add(read(part, 'T')); }
    if (thread) threads.add(thread);
  };
  for (const page of document.getPages()) for (const item of read(page.node, 'B')?.asArray?.() || []) follow(item);
  await eachDictionary(document, dict => {
    if (read(dict, 'S') !== key('Thread')) return;
    const target = read(dict, 'D'), title = plain(target);
    const thread = title && !dict.has(key('F')) && listed.find(item => plain(read(read(context.lookup(item), 'I'), 'Title')) === title);
    if (thread) dict.set(key('D'), thread);
    follow(dict.get(key('B')), target);
  });
  for (const thread of threads) {
    if (!(thread instanceof PDFDict)) continue;
    if (thread.has(key('I'))) {
      person(plain(read(read(thread, 'I'), 'Author')));
      thread.delete(key('I'));
      removed.add('titles and authors of article threads');
    }
    if (thread.has(key('Metadata'))) { thread.delete(key('Metadata')); removed.add('XMP metadata'); }
  }
  if (context.trailerInfo.ID) removed.add('identifier of the file');
  delete context.trailerInfo.ID;
  delete context.trailerInfo.Info;
  await removeMetadata(document, { info: !(editing && keepDrawing) });
  if (comments) left.add(plural(comments, 'comment or drawing', 'comments or drawings'));
  const files = [...context.enumerateIndirectObjects()].filter(([, object]) => dictOf(object)?.has(key('EF'))).length;
  if (files) left.add(plural(files, 'attached file'));

  // Names that are also written elsewhere, such as in a bookmark or a form field.
  const wanted = [...notes.people].filter(name => name.length > 2), seen = new Set();
  const visit = value => {
    if (value instanceof PDFString || value instanceof PDFHexString) { const text = value.decodeText(); for (const name of wanted) if (text.includes(name)) seen.add(name); }
    else if (value instanceof PDFArray) value.asArray().forEach(visit);
    else if (dictOf(value)) dictOf(value).values().forEach(visit);
  };
  for (const [, object] of context.enumerateIndirectObjects()) visit(object);
  for (const name of seen) left.add(`“${name}” in a bookmark, form field or other entry`);
  return { bytes: await document.save({ addDefaultPage: false, updateFieldAppearances: false }), removed: [...removed], left: [...left] };
}
