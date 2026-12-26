import { files, text, field, number, choice, toggle, color, tool, download, bytesOf, basename, requireFile, formatNumber, localDate, clamp } from './schema.js';
import { imageOf, canvasOf, imageBlob, imageResult, imageCanvas } from './images.js';
import { drawFiltered } from '../shared/canvas.js';
import { brandFields, brandFrom, documentPDF } from './business.js';
import { barcodeNote, loadPdfjs, undrawnBarcodes, viewFiles } from '../shared/pdf-view.js';
import { UNSPACED, countWords, slug } from '../shared/words.js';
import { once } from '../shared/once.js';
import { isMissingPart } from '../shared/loading.js';
import { frontmatterNote } from '../shared/frontmatter.js';
import { checkMarkup } from '../shared/markup-depth.js';
import { holdsPdf } from '../shared/file-routing.js';

// These parts load with the first run that uses them, because every page loads this file.
let besideArea;
const needPlace = async () => { ({ besideArea } = await import('../shared/place.js')); };
let compareTexts;
const needCompare = async () => { ({ compareTexts } = await import('../shared/compare.js')); };
let htmlToMarkdown, showHtml;
const needRender = async () => { ({ htmlToMarkdown, showHtml } = await import('../shared/render.js')); };
let readOdt;
const needOdt = async () => { ({ readOdt } = await import('../shared/odt.js')); };
let isRtf, readRtf;
const needRtf = async () => { ({ isRtf, readRtf } = await import('../shared/rtf.js')); };
let blocksForPDF, blocksMarkup, blocksText, blocksWords, leftOutNote;
const needTextBlocks = async () => { ({ blocksForPDF, blocksMarkup, blocksText, blocksWords, leftOutNote } = await import('../shared/text-blocks.js')); };
let linksNote, textStyles, withoutMarks;
const needTextStyles = async () => { ({ linksNote, textStyles, withoutMarks } = await import('../shared/text-styles.js')); };
let contentFormat, pictureFormat;
const needPictures = async () => { ({ contentFormat, pictureFormat } = await import('../shared/pictures.js')); };
let embedPicture, pictureForPDF, pictureKind;
const needPdfImage = async () => { ({ embedPicture, pictureForPDF, pictureKind } = await import('../shared/pdf-image.js')); };
let assemblePdf, assemblyNote, attachFiles, attachedFiles, clipPage, documentInfo, drawChangedFields, drawFormValues, drawOnView, embedView, encryptionOf, flattenForm, freeFileName, pageView, pdfSource, readerFont, removeAttachments, removeMetadata, removeScripts, removeUnused, storedText, streamData;
const needPdfPages = async () => { ({ assemblePdf, assemblyNote, attachFiles, attachedFiles, clipPage, documentInfo, drawChangedFields, drawFormValues, drawOnView, embedView, encryptionOf, flattenForm, freeFileName, pageView, pdfSource, readerFont, removeAttachments, removeMetadata, removeScripts, removeUnused, storedText, streamData } = await import('../shared/pdf-pages.js')); };
let checkEnd, damagedError, foreignError, isCutOff, needsPassword, loadPDF, passwordError, protectionOf, qpdfMessages, runQpdf, withPassword;
const needPdfOpen = async () => { ({ checkEnd, damagedError, foreignError, isCutOff, needsPassword, openFile: loadPDF, passwordError, protectionOf, qpdfMessages, runQpdf, withPassword } = await import('../shared/pdf-open.js')); };
let eraseText;
const needPdfErase = async () => { ({ eraseText } = await import('../shared/pdf-erase.js')); };
let hasLetters, isDrawn, readPage;
const needPdfReading = async () => { ({ hasLetters, isDrawn, readPage } = await import('../shared/pdf-reading.js')); };
let breather, pdfText, splitLines;
const needPdfText = async () => { ({ breather, pdfText, splitLines } = await import('../shared/pdf-text.js')); };
let openZip;
const needZip = async () => { ({ openZip } = await import('../shared/zip.js')); };
let linePlaces;
const needPageText = async () => { ({ linePlaces } = await import('../shared/page-text.js')); };

export const tools = {};
const pdf = files('application/pdf,.pdf', false, 'Choose a PDF');
const pdfs = { ...pdf, multiple: true, label: 'Choose PDFs' };
const pageField = field('pages', 'Pages or ranges (blank for all)', '', 'text', { placeholder: '1, 3–5, 8' });
const password = field('password', 'PDF password (if required)', '', 'password', { optional: true });
const pageNumber = number('page', 'Page number', 1, { min: 1 });
const press = { action: 'Process PDF' };
const lib = () => import('pdf-lib');
function pages(value, count) {
  if (!value.trim()) return Array.from({ length: count }, (_, i) => i);
  return value.trim().split(/[;,]/).flatMap(part => {
    const match = part.trim().match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!match) throw new Error('Use page numbers or ranges separated by commas.');
    const first = Number(match[1]);
    const last = Number(match[2] || first);
    if (first < 1 || last < 1 || first > count || last > count) throw new Error(`This PDF has ${counted(count, 'page')}.`);
    return Array.from({ length: Math.abs(last - first) + 1 }, (_, i) => first - 1 + i * (last >= first ? 1 : -1));
  });
}
const safeName = file => basename(file.name) || 'document';
const pdfDownload = (name, bytes) => download(name + '.pdf', bytes, 'application/pdf');
// The same file as a document of pdf-lib, for getText().
const origins = new WeakMap();
// Tools without a password field leave `password` out.
export async function pdfView(file, password) {
  await needPdfOpen();
  const pdfjs = await loadPdfjs();
  if (holdsPdf(new Uint8Array(await file.slice(0, 2048).arrayBuffer()))) throw damagedError(file);
  return withPassword(password, async key => {
    const open = async (data, given) => {
      const request = pdfjs.getDocument({ data, password: given, isEvalSupported: false, enableXfa: false, ...viewFiles });
      try { return await request.promise; } catch (error) { await request.destroy().catch(() => {}); throw error; }
    };
    const field = password !== undefined, origin = once(() => loadPDF(file, key));
    try {
      const bytes = await bytesOf(file);
      checkEnd(file, bytes);
      const view = await open(bytes, key);
      origins.set(view, origin);
      return view;
    } catch (error) {
      if (error.name === 'PasswordException') throw passwordError(file, key, { field });
      if (error.name === 'InvalidPDFException') {
        // pdf.js needs the end of a file. pdf-lib and QPDF find the pages without it.
        let repaired;
        try { repaired = await (await origin()).save({ updateFieldAppearances: false }); } catch (other) {
          if (other.password) throw passwordError(file, key, { field });
          throw other.foreign || !other.unreadable ? other : damagedError(file);
        }
        const view = await open(repaired).catch(() => { throw damagedError(file); });
        origins.set(view, origin);
        return view;
      }
      if (/unknown encryption method|unsupported encryption algorithm/.test(error.message)) throw foreignError(file);
      // pdf.js gives this name to every other error that it meets while it reads a file.
      throw error.name === 'UnknownErrorException' ? Object.assign(error, { unreadable: true }) : error;
    }
  });
}
const reducedNote = list => list.length && `The ${list.length === 1 ? 'picture' : 'pictures'} ${onPages(list)} ${list.length === 1 ? 'shows' : 'show'} fewer details, because the ${list.length === 1 ? 'page is' : 'pages are'} very large.`;
// Tells which pages were drawn smaller than wanted. scales: [page number, scale]
function scaleNote(scales, wanted) {
  const smaller = scales.filter(([, scale]) => scale < wanted), least = smaller.reduce((low, [, scale]) => Math.min(low, scale), wanted);
  if (!smaller.length) return '';
  // Two digits that count, and never more than the real scale.
  const digits = 10 ** Math.max(2, 1 - Math.floor(Math.log10(least))), shown = Math.floor(least * digits) / digits;
  const change = smaller.length === 1 ? `has the scale ${shown}` : smaller.every(([, scale]) => scale === least) ? `have the scale ${shown}` : `have scales from ${shown}`;
  return `The ${smaller.length === 1 ? 'picture' : 'pictures'} ${onPages(smaller.map(([page]) => page))} ${change} instead of ${wanted}. Browsers cannot draw larger ones.`;
}
// Draws a page at this scale, or at a smaller one if browsers could not draw the picture. viewport.scale is the one used.
export async function renderPage(document, index, scale = 1.25) {
  const page = await document.getPage(index + 1), { width, height } = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(scale, 16383 / Math.max(width, height), Math.sqrt(63.9e6 / (width * height))) });
  const canvas = canvasOf(Math.ceil(viewport.width), Math.ceil(viewport.height));
  await page.render({ canvas, viewport }).promise;
  return { canvas, page, viewport };
}
async function getText(document, index) {
  await needPdfReading();
  return readPage(await document.getPage(index + 1), origins.get(document));
}
// Text for comparing: line breaks count as spaces, and as nothing in scripts that do not put spaces between words.
const besideSpace = once(() => new RegExp(`(?<=[${UNSPACED}\\p{P}])\\s+(?=[${UNSPACED}])|(?<=[${UNSPACED}])\\s+(?=\\p{P})`, 'gu'));
const searchable = value => value.normalize('NFKC').toLowerCase().replace(besideSpace(), '').replace(/\s+/g, ' ').trim();
async function documentText(document, indices, signal) {
  const output = [];
  for (const index of indices) { signal?.throwIfAborted(); output.push(await getText(document, index)); }
  return output;
}
// What stands on top of a page: 'fields' of a form, 'notes' such as a stamp or a line that was drawn on it, or 'comments',
// of which the page shows an icon or a mark but not the text. A digital signature that nobody sees is a field without a
// size. The flags 2 and 32 hide a field or a note.
const COMMENTS = ['Text', 'FileAttachment', 'Sound', 'Highlight', 'Underline', 'Squiggly', 'StrikeOut', 'Caret'];
async function onTop(document, page) {
  const seen = (await (await document.getPage(page)).getAnnotations()).filter(({ rect, annotationFlags }) => rect[2] > rect[0] && rect[3] > rect[1] && !(annotationFlags & 34));
  const kinds = new Set(seen.map(({ subtype }) => (subtype === 'Widget' ? 'fields' : ['Link', 'Popup'].includes(subtype) ? '' : COMMENTS.includes(subtype) ? 'comments' : 'notes')));
  return ['fields', 'notes', 'comments'].find(kind => kinds.has(kind));
}
// Tells which pages show something but have no text to read. texts: [page number, text]; `name` where there are several files.
async function noTextNote(document, texts, name = '') {
  await needPdfReading();
  const empty = texts.filter(([, text]) => !text).map(([page]) => page), all = empty.length === texts.length, found = { drawn: [], fields: [], notes: [], comments: [] };
  // A blank page is no scan. A file that only pdf.js can read does not tell.
  const origin = empty.length && await origins.get(document)?.().catch(() => null);
  let filled = '';
  for (const page of empty) {
    const over = await onTop(document, page).catch(() => ''), drawn = !origin || await isDrawn(origin, page - 1).catch(() => true);
    if (drawn || over) found[drawn ? 'drawn' : over].push(page);
    if (drawn && over === 'fields') filled = ' PDF Form Inspector lists the form fields with their values.';
  }
  const sentence = text => text[0].toUpperCase() + text.slice(1), kinds = Object.entries(found).filter(([, pages]) => pages.length);
  const about = {
    fields: one => `What ${one ? 'it shows' : 'they show'} stands in form fields. PDF Form Inspector lists them with their values.`,
    notes: one => `What ${one ? 'it shows' : 'they show'} was put on ${one ? 'it' : 'them'} later, such as a text, a stamp or a drawing. OCR Studio can read text in ${one ? 'it' : 'them'}.`,
    comments: one => `${one ? 'It holds' : 'They hold'} only comments. A PDF reader opens their text.`,
  };
  if (all && empty.length && kinds.length < 2) {
    const one = texts.length === 1, start = `${sentence(one ? `page ${empty[0]}${name && ` of ${name}`}` : name || 'this PDF')} has no selectable text.`, [[kind] = []] = kinds;
    if (!kind) return `${start} ${one ? 'It is' : 'All pages are'} blank.`;
    return `${start} ${kind === 'drawn' ? `${one ? 'It is probably a picture, such as a scan' : 'The pages are probably pictures, such as scans'}. OCR Studio can read ${one ? 'it' : 'them'}.` : about[kind](true)}${filled}`;
  }
  return kinds.map(([kind, pages]) => {
    const one = pages.length === 1, list = `${onPages(pages).slice(3)}${name && ` of ${name}`}`;
    return `${sentence(pages.length > 10 ? `${pages.length} of the ${texts.length} pages${name && ` of ${name}`}` : list)} ${one ? 'has' : 'have'} no selectable text. ${kind === 'drawn' ? `If ${one ? 'it is a picture, such as a scan, OCR Studio can read it' : 'they are pictures, such as scans, OCR Studio can read them'}.` : about[kind](one)}`;
  }).join(' ') + filled;
}
// The texts of all pages of a file and what noTextNote() says about them, for a comparison
async function comparedText(view, name, signal) {
  const pages = await documentText(view, Array.from({ length: view.numPages }, (_, i) => i), signal);
  return { text: joinedText(pages), empty: await noTextNote(view, pages.map((text, i) => [i + 1, text]), name) };
}
const joinedText = pages => (pages.some(Boolean) ? pages.join('\n\n') : '');
// What a comparison of texts says. `sides` are the results of comparedText().
async function textDifference(sides, options) {
  await needCompare();
  const [left, right] = sides.map(({ text }) => text), { parts, stats, note } = await compareTexts(left, right, options);
  const same = !parts.some(part => part.added || part.removed) && (left || right) && (left === right ? 'The text of both PDFs is the same.' : 'The words of both PDFs are the same. Only spaces or line breaks differ.');
  return { diff: parts, stats, note: [same, note, ...sides.map(({ empty }) => empty)].filter(Boolean).join(' ') || undefined };
}
// Packs { name, blob } or { name, bytes }. To read a blob back takes far longer than to pack a page, so parts of a PDF come as bytes.
async function zipOutputs(name, items) {
  const { ZipWriter, BlobWriter, BlobReader, Uint8ArrayReader } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/zip'));
  for (const file of items) await writer.add(file.name, file.bytes ? new Uint8ArrayReader(file.bytes) : new BlobReader(file.blob), { useWebWorkers: false });
  return download(name + '.zip', await writer.close());
}
const subset = (document, indices, options) => assemblePdf(indices.map(index => ({ document, index })), options);
const everyPage = document => document.getPageIndices().map(index => ({ document, index }));
// pdf.js shows a ticked box as empty if its drawing has another name than the box asks for, as in forms made by
// LibreOffice. Where a page becomes a picture, the tick would be lost, so it is stored under that name first.
async function withTicks(view, document, indices) {
  await needPdfPages();
  const { ticked } = await drawFormValues(document, indices);
  if (!ticked) return view;
  await view.loadingTask.destroy();
  return pdfView(new Blob([await document.save()]));
}
// Opens a PDF of which pages are drawn.
async function pictureView(file, password) {
  await needPdfOpen();
  const view = await pdfView(file, password);
  try {
    const boxes = [...(await view.getFieldObjects())?.values() ?? []].flat();
    if (!boxes.some(box => box.value === 'Off')) return view;
    let document;
    // pdf.js opens some files that pdf-lib does not. They are shown as they are.
    try { document = await loadPDF(file, password); } catch (error) { if (error.unreadable) return view; throw error; }
    return await withTicks(view, document, document.getPageIndices());
  } catch (error) { await view.loadingTask.destroy(); throw error; }
}
// A JPEG goes into a PDF as it is, and photos in other formats become one. As PNG they would need ten times the room.
async function embedImage(document, file) {
  await Promise.all([needPdfImage(), needPictures()]);
  const start = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  if (pictureKind(start) === 'image/jpeg') return embedPicture(document, await pictureForPDF(file, file.name));
  const photo = (await contentFormat(file) || pictureFormat(file)) === 'HEIC' || String.fromCharCode(...start.subarray(8)) === 'WEBPVP8 ';
  const source = await imageOf(file);
  try {
    const data = await (await imageBlob(imageCanvas(source), photo ? 'JPEG' : 'PNG', 92)).arrayBuffer();
    return await (photo ? document.embedJpg(data) : document.embedPng(data));
  } finally { source.close?.(); }
}
// A new page in place of one that is turned into a picture. Bookmarks, and links unless told otherwise, still lead to it.
function standIn({ document, index }, options) {
  const { width, height } = pageView(document.getPage(index));
  return { size: [width, height], place: [{ document, index, draw: false, ...options }] };
}
async function savePDF(document, name, report, ...notes) {
  await needPdfPages();
  // Draw changed form values now. save() would do it after the old ones were cleared away and leave them in the file, and stops at letters outside Western European.
  const drawn = await drawChangedFields(document);
  await removeUnused(document);
  const note = [report && assemblyNote(report), assemblyNote(drawn), ...notes].filter(Boolean).join(' ');
  return { stats: { Pages: document.getPageCount() }, files: [pdfDownload(name, await document.save({ updateFieldAppearances: false }))], ...(note ? { note } : {}) };
}
tools['pdf-merge'] = tool('Merge several PDFs into one file, in the order selected.', [pdfs, password, toggle('reverse', 'Reverse file order')], async ({ files, password, reverse }, { signal }) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  requireFile(files, 'PDF');
  const entries = [];
  for (const file of reverse ? [...files].reverse() : files) entries.push(...everyPage(await loadPDF(file, password, signal)));
  const { document, report } = await assemblePdf(entries);
  return savePDF(document, 'merged', report);
}, press);
tools['pdf-interleave'] = tool('Put a scan of the front sides and one of the back sides together, page by page.', [pdfs, password], async ({ files, password }, { signal }) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  if (files.length < 2) throw new Error('Select at least two PDFs.');
  const inputs = [];
  for (const file of files) inputs.push(everyPage(await loadPDF(file, password, signal)));
  const entries = Array.from({ length: Math.max(...inputs.map(item => item.length)) }, (_, i) => inputs.map(group => group[i]).filter(Boolean)).flat();
  const { document, report } = await assemblePdf(entries);
  return savePDF(document, 'interleaved', report);
}, press);
tools['pdf-split'] = tool('Split a PDF by explicit page ranges or a fixed number of pages.', [pdf, password, field('ranges', 'Groups (use semicolons to separate output files)', '', 'text', { placeholder: '1–3; 5,7; 9–11' }), number('each', 'Pages per part (when groups are blank)', 1, { min: 1 })], async ({ files, password, ranges, each }, { signal }) => {
  await Promise.all([needPdfPages(), needPdfOpen(), needPdfText()]);
  const file = requireFile(files, 'PDF');
  const document = await loadPDF(file, password, signal);
  const count = document.getPageCount();
  const indexes = document.getPageIndices();
  const groups = ranges.trim() ? ranges.split(';').filter(group => group.trim()).map(value => pages(value, count)) :
    Array.from({ length: Math.ceil(count / each) }, (_, i) => indexes.slice(i * each, (i + 1) * each));
  if (!groups.length) throw new Error('Enter one or more page groups.');
  const results = [], reports = [], pause = breather(signal);
  const source = await pdfSource(document);
  for (const [i, group] of groups.entries()) {
    await pause();
    const part = await subset(source, group, { part: true });
    reports.push(part.report);
    results.push({ name: `${safeName(file)}-part-${i + 1}.pdf`, bytes: await part.document.save() });
  }
  const note = assemblyNote(reports);
  return { stats: { Parts: results.length }, files: [results.length === 1 ? download(results[0].name, results[0].bytes, 'application/pdf') : await zipOutputs('split', results)], ...(note ? { note } : {}) };
}, press);
const subsetOptions = {
  'pdf-extract': ['Save the selected pages as a new PDF.', pageField],
  'pdf-delete-pages': ['Remove pages while retaining the original order.', { ...pageField, label: 'Pages to delete' }],
  'pdf-reorder': ['Put the pages of a PDF in a new order by typing the page sequence.', { ...pageField, label: 'New page sequence', placeholder: '4, 2, 1, 3' }],
  'pdf-reverse': ['Put the pages of a PDF in reverse order, the last page first.'],
  'pdf-duplicate': ['Copy selected pages immediately after their originals.', { ...pageField, label: 'Pages to duplicate' }],
  'pdf-organizer': ['Reorder, extract and duplicate pages with a page sequence.', { ...pageField, label: 'New page sequence', placeholder: '4, 2, 2, 1' }],
  'pdf-extract-odd-even': ['Save only the odd or only the even pages of a PDF as a new file.', choice('parity', 'Keep pages', ['Odd', 'Even'])],
};
for (const [id, [description, extra]] of Object.entries(subsetOptions)) tools[id] = tool(description, [pdf, password, ...(extra ? [extra] : [])], async values => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  const file = requireFile(values.files, 'PDF');
  const document = await loadPDF(file, values.password);
  const all = document.getPageIndices();
  const parsed = pages(values.pages || '', all.length);
  const selected = new Set(parsed);
  if (id === 'pdf-delete-pages' && !values.pages.trim()) throw new Error('Enter the page numbers to delete.');
  const order = id === 'pdf-delete-pages' ? all.filter(index => !selected.has(index)) :
    id === 'pdf-reverse' ? all.reverse() :
    id === 'pdf-duplicate' ? all.flatMap(index => selected.has(index) ? [index, index] : [index]) :
    id === 'pdf-extract-odd-even' ? all.filter(index => values.parity === 'Odd' ? index % 2 === 0 : index % 2 === 1) : parsed;
  const output = await subset(document, order, { part: id.startsWith('pdf-extract') });
  return savePDF(output.document, safeName(file) + '-' + id.slice(4), output.report);
}, press);

const numbers = (key, title, value, min = 0, max = 10000) => number(key, title, value, { min, max, step: 'any' });
// A page can be 14,400 points long, and longer if it states a larger unit, so these have no upper limit.
const points = (key, title, value, min = 0) => number(key, `${title} (points)`, value, { min, step: 'any' });
const positions = [points('x', 'Left', 36), points('y', 'Top', 36)];
const rectangle = [...positions, points('width', 'Width', 180, 1), points('height', 'Height', 36, 1)];
const placeless = ['Fill form field', 'Rotate', 'Organize', 'Insert blank page'];
const besidePage = (values, size, page) => besideArea(values, size, { area: `page ${page}`, unit: 'points' });
const note = text('label', 'Text', 'LocalKit');
const inkField = color('ink', 'Text color', '#202328');
const sizeField = numbers('size', 'Font size (points)', 16, 4, 420);
const opacityField = numbers('opacity', 'Opacity (%)', 100, 0, 100);
const optionalImage = files('image/*', false, 'Optional PNG, JPEG or signature image', 'overlay');
const layoutOps = {
  'pdf-rotate': ['Turn selected PDF pages by 90, 180 or 270 degrees.', [choice('rotation', 'Rotation', ['90', '180', '270'])]],
  'pdf-watermark': ['Print a slanted text watermark such as DRAFT across the middle of selected PDF pages.', [{ ...note, value: 'DRAFT' }, { ...sizeField, value: 48 }, { ...opacityField, value: 25 }, inkField]],
  'pdf-page-numbers': ['Add page numbers in the footer.', [number('start', 'First number', 1), { ...sizeField, value: 11 }, inkField]],
  'pdf-header-footer': ['Add a line of text at the top or the bottom of selected PDF pages.', [field('header', 'Header text'), field('footer', 'Footer text'), { ...sizeField, value: 11 }, inkField]],
  'pdf-add-date': ['Stamp a chosen date or the current date on each selected page.', [field('date', 'Date override', '', 'date'), ...positions, sizeField, inkField]],
  'pdf-bates': ['Number documents with a fixed-width Bates stamp.', [field('prefix', 'Prefix', 'DOC-'), number('start', 'First number', 1), number('digits', 'Digits', 6, { min: 1, max: 16 }), { ...sizeField, value: 11 }, inkField]],
  'pdf-crop': ['Set the visible page crop box in PDF points.', rectangle],
  'pdf-remove-metadata': ['Clear common document information and XMP metadata.', []],
  'pdf-flatten': ['Flatten interactive PDF form fields into the page.', []],
  'pdf-annotate': ['Add text, a rectangle, or a highlight to selected pages.', [choice('action', 'Annotation', ['Text', 'Highlight', 'Rectangle']), note, ...rectangle, sizeField, inkField, opacityField]],
  'pdf-sign': ['Place a typed or image signature onto a PDF.', [text('label', 'Typed signature'), optionalImage, ...positions, sizeField, inkField]],
  'pdf-editor': ['Add text, a signature image, a highlight or a form value. “Replace text” takes the old text out of the file, but words inside a picture, as in a scan, are only covered. “Redact” removes both.', [choice('action', 'Edit', ['Text', 'Image', 'Highlight', 'Rectangle', 'Replace text', 'Redact', 'Fill form field', 'Rotate', 'Organize', 'Insert blank page']), note, optionalImage, field('formField', 'Form field name'), ...rectangle, sizeField, inkField, opacityField]],
  'pdf-studio': ['Organize or rotate pages, add text, pictures or highlights, or fill a form field. “Replace text” takes the old text out of the file, but words inside a picture, as in a scan, are only covered. “Redact” removes both.', [choice('action', 'Edit', ['Organize', 'Text', 'Image', 'Highlight', 'Rectangle', 'Replace text', 'Redact', 'Fill form field', 'Rotate', 'Insert blank page']), note, optionalImage, field('formField', 'Form field name'), ...rectangle, sizeField, inkField, opacityField]],
};
function pdfColor(value, rgb) {
  const [r, g, b] = value.match(/[a-f\d]{2}/gi).map(part => parseInt(part, 16) / 255);
  return rgb(r, g, b);
}
const fieldTypes = [['Text', 'PDFTextField'], ['Checkbox', 'PDFCheckBox'], ['Dropdown', 'PDFDropdown'], ['Radio group', 'PDFRadioGroup'], ['List box', 'PDFOptionList'], ['Signature', 'PDFSignature'], ['Button', 'PDFButton']];
const fieldType = (entry, pdfLib) => fieldTypes.find(([, name]) => entry instanceof pdfLib[name])?.[0] || 'Other';
const quoted = (list, most = 20) => list.slice(0, most).map(item => `“${item}”`).join(', ') + (list.length > most ? ' …' : '');
// What the boxes of a checkbox field or a radio group stand for, as { name, label }. Boxes that are ticked together count once.
function boxValues(entry, { PDFName, PDFArray }) {
  const { dict } = entry.acroField, shown = dict.lookup(PDFName.of('Opt')), found = [];
  for (const [i, widget] of entry.acroField.getWidgets().entries()) {
    const name = widget.getOnValue();
    if (name && !found.some(box => box.name === name)) found.push({ name, label: (shown instanceof PDFArray && storedText(dict.context.lookup(shown.get(i)))) || name.decodeText() });
  }
  return found;
}
// What readers show as ticked in a checkbox field or a radio group, as labels. They follow the state of each box, and the
// stored value only where a box has no state. LibreOffice can give a state another name than the one of its drawing.
function tickedBoxes(entry, pdfLib) {
  const off = pdfLib.PDFName.of('Off'), boxes = boxValues(entry, pdfLib), value = entry.acroField.getValue(), ticked = new Set();
  const held = value instanceof pdfLib.PDFName && value !== off ? value : null;
  for (const widget of entry.acroField.getWidgets()) {
    const name = widget.getOnValue(), state = widget.getAppearanceState();
    if (state ? state !== off : held && (held === name || boxes.length < 2)) ticked.add(boxes.find(box => box.name === name)?.label ?? (state || held).decodeText());
  }
  return [...ticked];
}
// The field with this name, or else the one whose name differs only in the spaces around it.
const namedField = (fields, name) => fields.find(entry => entry.getName() === name) || (name.trim() ? fields.find(entry => entry.getName().trim() === name.trim()) : undefined);
// Fills one form field and returns what was done.
function setField(entry, value, pdfLib) {
  const type = fieldType(entry, pdfLib);
  if (type === 'Text') {
    const most = entry.getMaxLength();
    if (most !== undefined && value.length > most) throw new Error(`This field takes at most ${most} characters.`);
    entry.setText(value);
    return value ? 'Filled' : 'Emptied';
  }
  if (type === 'Checkbox') {
    const boxes = boxValues(entry, pdfLib), same = text => text.toLowerCase() === value.toLowerCase();
    const yes = /^(?:yes|y|on|true|1|x|checked)$/i.test(value), no = /^(?:no|n|off|false|0|unchecked|)$/i.test(value);
    let box = boxes.find(({ label }) => label === value);
    if (!box && no) { entry.uncheck(); return 'Unchecked'; }
    if (!box && !yes) box = boxes.find(({ label, name }) => same(label) || name.decodeText() === value);
    if (!box && !yes) throw new Error(boxes.length > 1 ? `Choose one of ${quoted(boxes.map(({ label }) => label))}, or no.` : 'Use yes or no for a checkbox.');
    entry.check();
    if (boxes.length < 2) return 'Checked';
    box ??= boxes[0];
    // pdf-lib can only tick the first of several boxes.
    entry.acroField.dict.set(pdfLib.PDFName.of('V'), box.name);
    for (const widget of entry.acroField.getWidgets()) widget.setAppearanceState(widget.getOnValue() === box.name ? box.name : pdfLib.PDFName.of('Off'));
    return `Checked “${box.label}”`;
  }
  if (!['Dropdown', 'Radio group', 'List box'].includes(type)) throw new Error(`A ${type.toLowerCase()} field cannot be filled in here.`);
  if (!value) { entry.clear(); return 'Emptied'; }
  const options = entry.getOptions(), same = text => text.toLowerCase() === value.toLowerCase();
  const stored = type === 'Radio group' ? [] : entry.acroField.getOptions().map(option => storedText(option.value));
  const place = [options.indexOf(value), stored.indexOf(value), options.findIndex(same)].find(at => at >= 0);
  if (place === undefined && !(type === 'Dropdown' && entry.isEditable())) throw new Error(`Choose one of ${quoted(options)}.`);
  entry.select(place === undefined ? value : options[place]);
  // The form can store another value than the one it shows. pdf-lib stores the shown one. drawChangedFields() draws it.
  if (place !== undefined && stored[place] && stored[place] !== options[place]) entry.acroField.dict.set(pdfLib.PDFName.of('V'), pdfLib.PDFHexString.fromText(stored[place]));
  return 'Selected';
}

const counted = (count, one, many = one + 's') => `${count} ${count === 1 ? one : many}`;
const onPages = list => `on page${list.length === 1 ? '' : 's'} ${list.join(', ')}`;
// Tells what "Replace text" did, or would do, with the old text. found: [page number, what eraseText() returned]
function replacedNote(found, planned = false) {
  const pagesWith = test => found.filter(([, item]) => test(item)).map(([page]) => page);
  const letters = found.reduce((sum, [, item]) => sum + item.letters, 0);
  const none = pagesWith(item => !item.letters && !item.unread), unread = pagesWith(item => item.unread), pictures = pagesWith(item => item.pictures), notes = pagesWith(item => item.notes);
  const remains = [
    none.length && `No text ${planned ? 'is' : 'was'} found in this area ${onPages(none)}. What can be seen there ${planned ? 'will be' : 'is'} only covered.`,
    unread.length && `Some of the text ${onPages(unread)} cannot be taken out by this tool. It ${planned ? 'will be' : 'is'} only covered and can still be copied and searched.`,
    pictures.length && `A picture lies in this area ${onPages(pictures)}. Words inside a picture ${planned ? 'will be' : 'are'} only covered.`,
  ].filter(Boolean);
  return [
    letters && (planned ? `“Replace text” will take ${counted(letters, 'character')} out of the marked area.` : `${counted(letters, 'character')} of the old text ${letters === 1 ? 'was' : 'were'} taken out of the file.`),
    ...remains,
    remains.length && 'To remove everything in an area from the file, use the action “Redact” or the tool Redact PDF.',
    notes.length && `Form fields and notes in this area ${onPages(notes)} ${planned ? 'will stay' : 'were left'} as they are.`,
  ].filter(Boolean).join(' ');
}

const watermarkAngle = 32;
// Breaks a text into lines that fit on a page when they are turned, and makes them smaller only if there is no other way.
function fitTurned(face, content, { width, height, size }) {
  const turn = watermarkAngle * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  for (let now = size; ; now = Math.max(4, now * .94)) {
    for (let count = splitLines(content).length; ; count++) {
      const tall = count * now * 1.2, room = Math.min((width - tall * sin) / cos, (height - tall * cos) / sin);
      if (now > 4 && (room <= 0 || face.widestWord(content, now) > room)) break;
      const rows = face.wrap(content, Math.max(room, 10), now);
      if (rows.length <= count || now <= 4) return { rows, size: now };
    }
  }
}
// Draws on or changes the pages of a document. Returns { report, notes } for savePDF().
async function annotate(document, indices, values, id, signal) {
  await Promise.all([needPdfErase(), needPdfText(), needPageText(), needPlace()]);
  const pdfLib = await lib();
  const { StandardFonts, rgb, degrees, pushGraphicsState, popGraphicsState, concatTransformationMatrix, breakTextIntoLines } = pdfLib;
  if (id === 'pdf-remove-metadata') {
    await removeMetadata(document);
    return {};
  }
  if (id === 'pdf-flatten') return { report: await flattenForm(document) };
  if (values.action === 'Fill form field') {
    const fields = document.getForm().getFields(), entry = namedField(fields, values.formField || '');
    if (!entry) throw new Error(fields.length ? `There is no form field named “${values.formField}”. This PDF has ${quoted(fields.map(item => item.getName()))}.` : 'This PDF has no form fields.');
    const done = setField(entry, values.label, pdfLib);
    // Only a field with several boxes needs to tell which one was ticked.
    return done.includes('“') ? { notes: [`${done} in the field “${entry.getName()}”.`] } : {};
  }
  const ink = pdfColor(values.ink || '#222222', rgb);
  const size = values.size || 14, opacity = (values.opacity ?? 100) / 100, faint = opacity < 1 ? opacity : undefined, leading = size * 1.2;
  const stampOf = order => (id === 'pdf-bates' ? values.prefix + String(values.start + order).padStart(values.digits, '0') : String(values.start + order));
  const date = values.date || localDate();
  const type = await pdfText(document, { regular: [values.label, values.header, values.footer, date, ...(id === 'pdf-bates' || id === 'pdf-page-numbers' ? [values.prefix, '0123456789-.'] : [])] });
  const face = type.regular;
  let illustration;
  if (values.overlay?.length && (id === 'pdf-sign' || values.action === 'Image')) {
    illustration = await embedImage(document, values.overlay[0]);
  } else if (values.action === 'Image') throw new Error('Choose an image for the overlay.');
  let signature;
  if (id === 'pdf-sign' && !illustration) {
    signature = await readerFont(document, StandardFonts.TimesRomanItalic);
    // pdf-lib draws a tab as spaces.
    try { signature.encodeText(splitLines(values.label).join('').replaceAll('\t', ' ')); } catch { signature = null; }
  }
  const cut = new Set(), cutRight = new Set(), outside = [], replaced = [], pause = breather(signal);
  const source = values.action === 'Replace text' && await pdfSource(document), placed = values.x !== undefined && !placeless.includes(values.action);
  for (const [order, index] of indices.entries()) {
    await pause();
    const page = document.getPage(index);
    const view = pageView(page);
    if (id === 'pdf-rotate' || values.action === 'Rotate') {
      page.setRotation(degrees((view.rotation + Number(values.rotation || 90)) % 360));
      continue;
    }
    if (id === 'pdf-crop') {
      if (values.x + values.width > view.width + .5 || values.y + values.height > view.height + .5) throw new Error(`The crop extends past page ${index + 1}.`);
      const area = view.areaToFile(values);
      page.setCropBox(area.x, area.y, area.width, area.height);
      continue;
    }
    if (placed) {
      const beside = besidePage(values, view, index + 1);
      if (beside) { outside.push([index + 1, beside]); continue; }
    }
    if (values.action === 'Replace text') replaced.push([index + 1, await eraseText(source, index, values)]);
    await drawOnView(page, ({ width, height }) => {
      const y = height - (values.y || 0);
      const x = values.x || 0;
      // On a narrow page the usual texts stand nearer to its edges.
      const margin = Math.min(36, width / 8), least = Math.min(10, margin);
      // Writes a text whose first line starts at x, y, or with `up` its last one. Lines end 36 points before the edge of the
      // page, or less on a narrow page. Only a word that does not fit before the edge itself is broken.
      const rowsOf = (content, x, size) => face.wrap(content, Math.max(width - margin - x, Math.min(face.widestWord(content, size), width - x), 1), size);
      // Lines from the right end where the longest line ends, or `room` points behind x.
      const write = (content, x, y, up = false, high = size, room) => {
        if (!content) return;
        const rows = rowsOf(content, x, high), leading = high * 1.2;
        room ??= Math.max(...rows.map(row => face.width(row, high)));
        rows.forEach((row, i) => {
          const at = { size: high, color: ink, opacity, room }, place = y + (up ? rows.length - 1 - i : -i) * leading;
          if (id !== 'pdf-sign') { face.draw(page, row, { ...at, x, y: place }); return; }
          // The installed fonts for other alphabets have no slanted letters.
          page.pushOperators(pushGraphicsState(), concatTransformationMatrix(1, 0, .21, 1, x, place));
          face.draw(page, row, { ...at, x: 0, y: 0 });
          page.pushOperators(popGraphicsState());
        });
        if (y - (up ? 0 : rows.length - 1) * leading < 0) cut.add(index + 1);
        if (rows.some(row => face.width(row, high) > width - x + .5)) cutRight.add(index + 1);
      };
      if (id === 'pdf-watermark') {
        const { rows, size: fitted } = fitTurned(face, values.label, { width: width - 24, height: height - 24, size });
        const turn = watermarkAngle * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
        rows.forEach((row, i) => {
          const along = -face.width(row, fitted) / 2, up = ((rows.length - 1) / 2 - i) * fitted * 1.2 - fitted * .357;
          face.draw(page, row, { x: width / 2 + along * cos - up * sin, y: height / 2 + along * sin + up * cos, size: fitted, angle: watermarkAngle, color: ink, opacity });
        });
      } else if (id === 'pdf-page-numbers' || id === 'pdf-bates') {
        const stamp = stampOf(order), [, bottom, high] = linePlaces(height, size, [0, 1], { bottom: 21 }), fitted = face.shrink(stamp, width - margin - least, high, Math.min(1, high));
        face.draw(page, stamp, { x: Math.max(least, width - margin - face.width(stamp, fitted)), y: bottom, size: fitted, color: ink });
      } else if (id === 'pdf-header-footer') {
        // Smaller letters can need fewer lines, so they are made smaller step by step.
        let high = size, top, bottom;
        for (let fits; ;) {
          [top, bottom, fits] = linePlaces(height, high, [values.header, values.footer].map(content => (content ? rowsOf(content, margin, high).length : 0)), { top: 36 });
          if (fits === high) break;
          high = Math.max(fits, high * .95);
        }
        write(values.header, margin, top, false, high, width - 2 * margin);
        write(values.footer, margin, bottom, true, high, width - 2 * margin);
      } else if (id === 'pdf-add-date') write(date, x, y - size);
      else if (illustration) {
        const scaled = illustration.scaleToFit(values.width || 180, values.height || 100);
        page.drawImage(illustration, { x, y: y - scaled.height, ...scaled, opacity: faint });
      } else if (['Rectangle', 'Highlight'].includes(values.action)) {
        const highlight = values.action === 'Highlight';
        page.drawRectangle({ x, y: y - values.height, width: values.width, height: values.height, ...(highlight ? { color: rgb(1, .9, .24), opacity: Math.min(.45, opacity) } : { borderColor: ink, borderWidth: 2, borderOpacity: faint }) });
      } else {
        if (values.action === 'Replace text') page.drawRectangle({ x, y: y - values.height, width: values.width, height: values.height, color: rgb(1, 1, 1) });
        if (signature) {
          const wide = line => signature.widthOfTextAtSize(line, size), room = Math.max(1, width - margin - x);
          // As in write(), only a word that does not fit before the edge of the page is broken.
          const rows = breakTextIntoLines(splitLines(values.label).join('\n'), [' '], room, wide)
            .flatMap(line => (wide(line.trimEnd()) > Math.max(1, width - x) ? breakTextIntoLines(line.trimEnd(), [''], room, wide) : line));
          page.drawText(rows.join('\n'), { font: signature, size, color: ink, x, y: y - size, lineHeight: leading });
          if (y - size - (rows.length - 1) * leading < 0) cut.add(index + 1);
          if (rows.some(row => wide(row.trimEnd()) > width - x + .5)) cutRight.add(index + 1);
        } else write(values.label, x, y - size);
      }
    });
  }
  if (outside.length && outside.length === indices.length) throw new Error(outside[0][1]);
  const beside = outside.length && `The chosen place lies outside ${onPages(outside.map(([page]) => page)).slice(3)}, so nothing was added there.`;
  return { notes: [beside, replaced.length && replacedNote(replaced), cutRight.size && `Some text runs over the right edge ${onPages([...cutRight])}.`, cut.size && `Some text runs over the bottom edge ${onPages([...cut])}.`, type.note()] };
}
for (const [id, [description, fields]] of Object.entries(layoutOps)) tools[id] = tool(description, [pdf, password, ...(['pdf-flatten', 'pdf-remove-metadata'].includes(id) ? [] : [pageField]), ...fields], async (values, context) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  const { signal } = context;
  if (values.action === 'Redact') return tools['pdf-redact'].run({ ...values, ink: '#000000' }, context);
  const file = requireFile(values.files, 'PDF');
  const document = await loadPDF(file, values.password, signal);
  const indices = pages(values.pages || '', document.getPageCount());
  if (values.action === 'Organize') {
    const output = await subset(document, indices);
    return savePDF(output.document, safeName(file) + '-organized', output.report);
  }
  if (values.action === 'Insert blank page') {
    const { width, height } = pageView(document.getPage(indices.at(-1)));
    document.insertPage(indices.at(-1) + 1, [width, height]);
    return savePDF(document, safeName(file) + '-edited');
  }
  const { report, notes = [] } = await annotate(document, [...new Set(indices)], values, id, signal);
  return savePDF(document, safeName(file) + '-edited', report, ...notes);
}, press);

for (const [id, action] of Object.entries({
  'pdf-compress': 'Compress', 'pdf-unlock': 'Unlock', 'pdf-protect': 'Protect', 'pdf-change-password': 'Change password', 'pdf-restrict': 'Restrict permissions',
})) {
  tools[id] = tool({
    Compress: 'Make a PDF file smaller: recompress its data and, if wanted, store its images as JPEG where that is smaller.',
    Unlock: 'Remove the password from a PDF you can open, so that it opens without one.',
    Protect: 'Lock a PDF with a password (AES-256 encryption), so that only people who know it can open it.',
    'Change password': 'Replace an existing PDF password with a new password.',
    'Restrict permissions': 'Encrypt a PDF and forbid printing, editing or copying its text.',
  }[action], [pdf, password, ...(['pdf-protect', 'pdf-change-password', 'pdf-restrict'].includes(id) ? [
    field('newKey', id === 'pdf-restrict' ? 'Open password (optional)' : 'New reader password', '', 'password', { optional: id === 'pdf-restrict' }),
    field('owner', id === 'pdf-restrict' ? 'Owner password' : 'Owner password (optional)', '', 'password', { optional: id !== 'pdf-restrict' }),
  ] : []), ...(id === 'pdf-restrict' ? [toggle('print', 'Allow printing'), toggle('modify', 'Allow editing'), toggle('copy', 'Allow copying')] : []), ...(id === 'pdf-compress' ? [toggle('images', 'Also recompress images as JPEG (some quality loss)', true)] : [])], async (values, { signal, progress }) => {
    await needPdfOpen();
    const file = requireFile(values.files, 'PDF');
    const args = [...(values.password ? [`--password=${values.password}`] : []), '/input.pdf'];
    if (id === 'pdf-compress') args.push('--recompress-flate', '--compression-level=9', '--object-streams=generate', ...(values.images === false ? [] : ['--optimize-images']));
    else if (id === 'pdf-unlock') args.push('--decrypt');
    else {
      if (id === 'pdf-restrict') {
        if (!values.owner || values.owner === values.newKey) throw new Error('Enter an owner password that differs from the open password.');
      } else if (!values.newKey) throw new Error(values.owner ? 'Enter a new reader password as well. With only an owner password everybody could open the file. To limit only printing, copying or editing, use the tool Restrict PDF Permissions.' : 'Enter a new reader password.');
      args.push('--encrypt', `--user-password=${values.newKey}`, `--owner-password=${values.owner || values.newKey}`, '--bits=256');
      if (id === 'pdf-restrict') args.push(`--print=${values.print ? 'full' : 'none'}`, `--modify=${values.modify ? 'all' : 'none'}`, `--extract=${values.copy ? 'y' : 'n'}`);
      args.push('--');
    }
    progress('Processing PDF streams…');
    const { output } = await runQpdf(file, [...args, '/output.pdf'], { signal, unlock: id !== 'pdf-unlock' });
    return { stats: { Original: formatNumber(file.size) + ' bytes', Result: formatNumber(output.length) + ' bytes' }, files: [pdfDownload(safeName(file) + '-' + id.slice(4), output)] };
  }, press);
}

for (const [id, about] of Object.entries({
  'pdf-viewer': 'View a page of a PDF at a chosen zoom and find the pages that contain a word.',
  'pdf-presentation': 'Present PDF pages full screen and navigate with the keyboard.',
  'pdf-screenshot': 'Save one page of a PDF as a PNG picture at the scale you choose.',
  'pdf-to-images': 'Save selected PDF pages as PNG, JPEG or WebP pictures.',
  'pdf-to-png': 'Save selected PDF pages as PNG pictures, without quality loss.',
  'pdf-to-jpg': 'Save selected PDF pages as JPG (JPEG) pictures.',
  'pdf-to-webp': 'Save selected PDF pages as WebP pictures, for small files on web pages.',
})) {
  const all = id.startsWith('pdf-to-');
  const slides = id === 'pdf-presentation';
  const format = id === 'pdf-to-jpg' ? 'JPEG' : id === 'pdf-to-webp' ? 'WebP' : 'PNG';
  tools[id] = tool(about, [pdf, password, all ? pageField : pageNumber, numbers('scale', 'Render scale', 1.25, .25, 4), ...(!all && !slides ? [field('query', 'Search text (optional)')] : []), ...(id === 'pdf-to-images' ? [choice('format', 'Output format', ['PNG', 'JPEG', 'WebP'])] : [])], async (values, { progress, signal }) => {
    const file = requireFile(values.files, 'PDF');
    const view = await pictureView(file, values.password);
    try {
      const indices = pages(all ? values.pages : String(values.page), view.numPages);
      const output = [], scales = [];
      const said = async (drawn, more) => {
        const note = [more, scaleNote(scales, values.scale), barcodeNote(await undrawnBarcodes(view, drawn))].filter(Boolean).join(' ');
        return note ? { note } : {};
      };
      for (const [order, index] of indices.entries()) {
        signal?.throwIfAborted();
        progress(`Rendering page ${order + 1} of ${indices.length}…`);
        const { canvas, viewport } = await renderPage(view, index, values.scale);
        scales.push([index + 1, viewport.scale]);
        if (slides) return { ...await said([index]), canvas, stats: { Page: index + 1, Pages: view.numPages }, presentation: { page: index + 1, pages: view.numPages } };
        if (id === 'pdf-viewer') {
          const query = searchable(values.query);
          const texts = query ? await documentText(view, pages('', view.numPages), signal) : [];
          const matches = texts.flatMap((text, i) => (searchable(text).includes(query) ? [i + 1] : []));
          return { ...await said([index], await noTextNote(view, texts.map((text, i) => [i + 1, text]))), canvas, stats: { Page: index + 1, Pages: view.numPages, ...(query ? { 'Matching pages': matches.join(', ') || 'None' } : {}) } };
        }
        const rendered = await imageResult(canvas, `${safeName(file)}-page-${index + 1}`, values.format || format);
        output.push(rendered.files[0]);
      }
      return { ...await said(indices), stats: { Pages: output.length }, files: output.length > 4 ? [await zipOutputs(safeName(file) + '-pages', output)] : output };
    } finally { await view.loadingTask.destroy(); }
  }, press);
}
const pdfTextTools = {
  'pdf-to-text': 'Extract selectable text from a PDF into a text file.',
  'pdf-word-counter': 'Count the words in selectable PDF text.',
  'pdf-to-html': 'Export extracted PDF text as an HTML document.',
};
const escape = value => value.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
for (const [id, description] of Object.entries(pdfTextTools)) tools[id] = tool(description, [pdf, password, pageField], async ({ files, password, pages: range }, { signal } = {}) => {
  const file = requireFile(files, 'PDF');
  const document = await pdfView(file, password);
  try {
    const indices = pages(range, document.numPages);
    const chunks = await documentText(document, indices, signal);
    const output = chunks.join('\n\n'), note = await noTextNote(document, chunks.map((text, i) => [indices[i] + 1, text]));
    const stats = { Pages: indices.length, Words: countWords(output) };
    if (id === 'pdf-word-counter') return { stats, ...(note ? { note } : {}) };
    // An empty text, so that a next tool does not take the statistics for it.
    if (!output.trim()) return { stats, text: '', ...(note ? { note } : {}) };
    const format = id === 'pdf-to-html' ? 'html' : 'txt';
    const exported = format === 'html' ? '<!doctype html><meta charset="utf-8"><title>PDF text</title>' + chunks.map((value, i) => `<section><h2>Page ${indices[i] + 1}</h2><pre>${escape(value)}</pre></section>`).join('\n') : output;
    return { stats, text: exported, files: [download(safeName(file) + '.' + format, exported, format === 'html' ? 'text/html' : 'text/plain')], ...(note ? { note } : {}) };
  } finally { await document.loadingTask.destroy(); }
}, press);

// The attachments of a damaged file that pdf-lib and QPDF do not open. pdf.js finds the objects of many of them.
async function salvagedFiles(file, password) {
  const view = await pdfView(file, password);
  try {
    const found = [...await view.getAttachments() ?? []].map(([id, { filename, content }]) => ({ id, name: filename, content }));
    for (let i = 1; i <= view.numPages; i++) {
      const notes = await view.getPage(i).then(page => page.getAnnotations()).catch(() => []);
      for (const note of notes) if (note.subtype === 'FileAttachment' && note.file) found.push({ id: note.fileId, name: note.file.filename, content: note.file.content });
    }
    const files = [];
    for (const { id, name, content } of found) {
      const data = content ?? await view.getAttachmentContent(id).catch(() => null) ?? null;
      const known = data && files.some(item => item.name === name && item.data?.length === data.length && item.data.every((byte, at) => byte === data[at]));
      if (!known) files.push({ name: name.split(/[\\/]/).at(-1) || 'attachment', data });
    }
    return files;
  } finally { await view.loadingTask.destroy(); }
}

const accessWords = { password: 'A password is needed to open it.', free: 'It opens without a password, but restricts what readers may do.', foreign: 'Only the program it was made for can open it.' };
// What it takes to open an encrypted file.
const openedBy = async (file, signal) => {
  try { return accessWords[await needsPassword(file, signal) ? 'password' : 'free']; }
  catch (error) { if (error.foreign) return accessWords.foreign; throw error; }
};
const inspections = {
  'pdf-inspector': 'Inspect metadata and document dimensions.',
  'pdf-size-analyzer': 'Break down stored PDF stream bytes by images, fonts and page content.',
  'pdf-structure': 'Inspect the page tree, metadata, and indirect objects.',
  'pdf-page-counter': 'Count the pages of one or more documents.',
  'pdf-page-dimensions': 'List the width, height and rotation of every page.',
  'pdf-version': 'Read the PDF version and encryption indicators.',
  'pdf-fonts': 'List font resources used across the document.',
  'pdf-color-space': 'Inspect named and embedded image color spaces and annotation types.',
  'pdf-attachments': 'Extract files embedded as PDF attachments.',
};
for (const [id, description] of Object.entries(inspections)) tools[id] = tool(description, [id === 'pdf-page-counter' ? pdfs : pdf, password], async ({ files, password }, { signal }) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  const file = requireFile(files, 'PDF');
  if (id === 'pdf-page-counter') {
    const rows = [];
    for (const current of files) {
      signal?.throwIfAborted();
      const view = await pdfView(current, password);
      rows.push([current.name, view.numPages]);
      await view.loadingTask.destroy();
    }
    return { stats: { 'Total pages': rows.reduce((sum, row) => sum + row[1], 0) }, table: { headers: ['File', 'Pages'], rows } };
  }
  if (id === 'pdf-attachments') {
    let found, rest = '';
    try { found = await attachedFiles(await loadPDF(file, password, signal)); } catch (error) {
      if (!error.unreadable || error.password || error.foreign) throw error;
      found = await salvagedFiles(file, password).catch(other => { throw other.unreadable && !other.password ? error : other; });
      rest = `This PDF is damaged. ${found.length ? 'These are the attachments that can still be found in it' : 'No attachments could be found in it'}.`;
    }
    const taken = new Set(), unread = found.filter(item => !item.data);
    const note = [rest, unread.length && `${counted(unread.length, 'attachment')} could not be read: ${quoted(unread.map(item => item.name))}.`].filter(Boolean).join(' ');
    return {
      stats: { Attachments: found.length }, files: found.filter(item => item.data).map(item => download(freeFileName(item.name, taken), item.data)),
      ...(note ? { note } : {}),
    };
  }
  // null: not encrypted.
  const encryption = await encryptionOf(await bytesOf(file)), kind = encryption ? ` (${encryption})` : '';
  const version = (await file.slice(0, 1024).text()).match(/%PDF-([\d.]+)/)?.[1] || 'Unknown';
  let access = '';
  if (id === 'pdf-version' && encryption !== null) {
    access = await openedBy(file, signal);
    const closed = { stats: { Bytes: file.size, Version: version, Encrypted: `Yes${kind}. ${access}` } };
    if (access === accessWords.foreign) return closed;
    if (access === accessWords.password && !password) return { ...closed, note: 'Enter the password to see the pages as well.' };
  }
  const document = await loadPDF(file, password, signal);
  const { PDFName, PDFDict, PDFRawStream, PDFArray } = await lib();
  const stats = { Pages: document.getPageCount(), Bytes: file.size };
  if (id === 'pdf-size-analyzer') {
    const streams = { 'Image bytes': 0, 'Font bytes': 0, 'Page content bytes': 0, 'Other stream bytes': 0 };
    const pageContents = new Set();
    const fonts = new Set();
    for (const page of document.getPages()) {
      const contents = page.node.Contents();
      for (const entry of contents instanceof PDFArray ? contents.asArray() : [contents]) {
        if (entry) pageContents.add(document.context.lookup(entry));
      }
    }
    for (const [, object] of document.context.enumerateIndirectObjects()) {
      if (!(object instanceof PDFDict)) continue;
      if (object.get(PDFName.of('Type'))?.toString() !== '/FontDescriptor') continue;
      for (const key of ['FontFile', 'FontFile2', 'FontFile3']) {
        const stream = object.get(PDFName.of(key));
        if (stream) fonts.add(document.context.lookup(stream));
      }
    }
    for (const [, object] of document.context.enumerateIndirectObjects()) {
      if (!(object instanceof PDFRawStream)) continue;
      const label = object.dict.get(PDFName.of('Subtype'))?.toString() === '/Image' ? 'Image bytes' :
        fonts.has(object) ? 'Font bytes' : pageContents.has(object) ? 'Page content bytes' : 'Other stream bytes';
      streams[label] += object.getContentsSize();
    }
    return { stats: { ...stats, ...streams } };
  }
  if (id === 'pdf-fonts' || id === 'pdf-color-space') {
    const found = new Map();
    const key = name => PDFName.of(name);
    const colorSpace = id === 'pdf-color-space';
    const show = value => (value && document.context.lookup(value)?.toString()) || '';
    // The letters of a Type 3 font are drawings in the file, and it needs no name.
    const showFont = (name, value) => {
      const font = document.context.lookup(value), named = (from, entry) => { const found = document.context.lookup(from?.get?.(key(entry))); return found instanceof PDFName ? found.toString() : ''; };
      const drawn = named(font, 'Subtype') === '/Type3' ? ' (Type 3)' : '';
      return (named(font, 'BaseFont') || named(document.context.lookup(font?.get?.(key('FontDescriptor'))), 'FontName') || named(font, 'Name') || name.toString()) + drawn;
    };
    for (const [i, page] of document.getPages().entries()) {
      const seen = new Set();
      const add = label => {
        if (!label) return;
        const resource = label.length > 250 ? label.slice(0, 247) + '…' : label;
        if (!found.has(resource)) found.set(resource, new Set());
        found.get(resource).add(i + 1);
      };
      function visit(resources) {
        if (!(resources instanceof PDFDict) || seen.has(resources)) return;
        seen.add(resources);
        const dictionary = resources.lookupMaybe(key(colorSpace ? 'ColorSpace' : 'Font'), PDFDict);
        for (const [name, ref] of dictionary?.entries() || []) add(colorSpace ? show(ref) || name.toString() : showFont(name, ref));
        const objects = resources.lookupMaybe(key('XObject'), PDFDict);
        for (const [, ref] of objects?.entries() || []) {
          const object = document.context.lookup(ref);
          if (!(object instanceof PDFRawStream)) continue;
          const subtype = object.dict.get(key('Subtype'))?.toString();
          if (subtype === '/Form') visit(object.dict.lookupMaybe(key('Resources'), PDFDict));
          else if (colorSpace && subtype === '/Image') add(show(object.dict.get(key('ColorSpace'))));
        }
      }
      visit(page.node.Resources());
      if (colorSpace) {
        const annotations = page.node.Annots();
        for (const ref of annotations?.asArray() || []) {
          const subtype = document.context.lookup(ref)?.get?.(key('Subtype'));
          if (subtype) add('Annotation ' + subtype.toString());
        }
      }
    }
    return { stats: { ...stats, Resources: found.size }, table: { headers: ['Resource', 'Pages'], rows: [...found].map(([name, indices]) => [name, [...indices].join(', ')]) } };
  }
  if (['pdf-structure', 'pdf-inspector', 'pdf-version'].includes(id)) {
    // A file that was changed later can state a newer version in its catalog.
    const later = document.catalog.lookup(PDFName.of('Version'))?.decodeText?.();
    stats.Version = later && !(Number(later) <= Number(version)) ? later : version;
    if (id === 'pdf-structure') stats.Objects = document.context.enumerateIndirectObjects().length;
    if (id === 'pdf-version') stats.Encrypted = encryption === null ? 'No' : `Yes${kind}. ${access}`;
    else for (const [name, value] of Object.entries(documentInfo(document, ['Title', 'Author', 'Producer']))) stats[name] = value || '—';
  }
  return { stats, table: { headers: ['Page', 'Width (pt)', 'Height (pt)', 'Rotation'], rows: document.getPages().map((page, i) => [i + 1, page.getWidth(), page.getHeight(), page.getRotation().angle]) } };
}, press);
// A page with text or form fields is not blank, however little there is of it.
async function hasWords(document, index) {
  await needPdfReading();
  if (await hasLetters(await document.getPage(index + 1))) return true;
  return (await (await document.getPage(index + 1)).getAnnotations()).some(note => note.subtype === 'Widget');
}
tools['pdf-delete-blank'] = tool('Find pages without text, form fields and visible marks, and remove them. The result lists the removed pages.', [pdf, password, numbers('threshold', 'Maximum marked area (%)', .08, 0, 10)], async ({ files, password, threshold }, { signal, progress }) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  const file = requireFile(files, 'PDF');
  const view = await pictureView(file, password);
  try {
    const keep = [], blank = [];
    for (let i = 0; i < view.numPages; i++) {
      signal?.throwIfAborted();
      progress(`Checking page ${i + 1} of ${view.numPages}…`);
      if (await hasWords(view, i)) { keep.push(i); continue; }
      const { width, height } = (await view.getPage(i + 1)).getViewport({ scale: 1 });
      const { canvas } = await renderPage(view, i, Math.min(1, 2400 / Math.max(width, height)));
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      let marked = 0;
      for (let n = 0; n < data.length; n += 4) if (data[n] + data[n + 1] + data[n + 2] < 690) marked++;
      if (100 * marked / (data.length / 4) > threshold) keep.push(i); else blank.push(i + 1);
    }
    if (!keep.length) throw new Error('Every page of this PDF is blank, so no file was made.');
    const { document, report } = await subset(await loadPDF(file, password, signal), keep);
    const made = await savePDF(document, 'without-blank-pages', report, blank.length ? `Removed as blank: page${blank.length === 1 ? '' : 's'} ${blank.join(', ')}.` : 'No blank pages were found.');
    return { ...made, stats: { ...made.stats, 'Removed pages': blank.length } };
  } finally { await view.loadingTask.destroy(); }
}, press);
// Returns { canvas, width, height }, with the size of the page in points.
async function comparisonPage(document, index) {
  if (index >= document.numPages) return null;
  const { width, height } = (await document.getPage(index + 1)).getViewport({ scale: 1 });
  return { canvas: (await renderPage(document, index, Math.min(1, 900 / Math.max(width, height)))).canvas, width, height };
}

function onWhite(image, width, height) {
  const canvas = canvasOf(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  if (image) ctx.drawImage(image, 0, 0);
  return ctx;
}

// Returns how many pixels differ. With `preview` they are drawn there, each place in a frame.
function difference(left, right, width, height, preview) {
  const a = left.getImageData(0, 0, width, height).data;
  const b = right.getImageData(0, 0, width, height).data;
  let changed = 0;
  const pixels = preview?.createImageData(width, height), step = 16, across = Math.ceil(width / step), cells = new Set();
  for (let i = 0; i < a.length; i += 4) {
    const differs = a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2];
    if (differs) changed++;
    if (!pixels) continue;
    if (differs) {
      const n = i / 4;
      cells.add(Math.floor(Math.floor(n / width) / step) * across + Math.floor(n % width / step));
      pixels.data[i] = 166;
      pixels.data[i + 1] = 42;
      pixels.data[i + 2] = 84;
    } else {
      const faint = Math.round(230 + 25 * (a[i] + a[i + 1] + a[i + 2]) / 765);
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = faint;
    }
    pixels.data[i + 3] = 255;
  }
  if (pixels) preview.putImageData(pixels, 0, 0);
  // Changed squares that touch each other share a frame, so that a single changed digit can be found.
  while (cells.size) {
    const open = [cells.values().next().value], box = [Infinity, Infinity, -1, -1];
    cells.delete(open[0]);
    while (open.length) {
      const cell = open.pop(), x = cell % across, y = Math.floor(cell / across);
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1);
      for (let down = -1; down <= 1; down++) for (let along = -1; along <= 1; along++) {
        const next = cell + down * across + along;
        if (x + along >= 0 && x + along < across && cells.delete(next)) open.push(next);
      }
    }
    const [x, y, x2, y2] = box.map(value => value * step), edge = 1.5;
    preview.strokeStyle = '#c2185b';
    preview.lineWidth = 2;
    const [from, top, to, bottom] = [Math.max(edge, x - 4), Math.max(edge, y - 4), Math.min(width - edge, x2 + 4), Math.min(height - edge, y2 + 4)];
    preview.strokeRect(from, top, to - from, bottom - top);
  }
  return changed;
}
// "0.35%", and never "0.00%" for a page that has a change
const changedShare = (changed, all) => (changed / all >= .00005 ? (100 * changed / all).toFixed(2) + '%' : `less than 0.01% (${counted(changed, 'pixel')})`);
// The first sentence of a comparison. The lists hold page numbers.
function pageDifferences(count, changed, missing) {
  const few = list => (list.length > 40 ? list.slice(0, 40).join(', ') + ' …' : list.join(', '));
  const shared = count - missing.length, one = list => list.length === 1;
  return [
    shared && (!changed.length ? `No difference: ${shared === 1 ? 'the page looks' : missing.length ? `the first ${shared} pages look` : `all ${shared} pages look`} the same in both PDFs.`
      : `Page${one(changed) ? '' : 's'} ${few(changed)} ${one(changed) ? 'differs' : 'differ'}${shared > 1 ? ` (${changed.length} of ${shared} pages)` : ''}.`),
    missing.length && `Page${one(missing) ? '' : 's'} ${few(missing)} ${one(missing) ? 'is' : 'are'} only in one of the PDFs.`,
  ].filter(Boolean).join(' ');
}

tools['pdf-compare'] = tool('Compare PDF pages side by side, overlaid, blinking, or marked by visual difference.', [
  pdf, { ...pdf, id: 'other', label: 'Choose comparison PDF' }, password, pageNumber,
  choice('mode', 'Comparison view', ['Side by side', 'Overlay', 'Blink', 'Difference', 'Text']),
], async ({ files, other, password, page, mode }, { signal, progress }) => {
  const first = await pictureView(requireFile(files, 'first PDF'), password);
  let second;
  try {
    second = await pictureView(requireFile(other, 'second PDF'), password);
    const stats = { 'Original pages': first.numPages, 'Compared pages': second.numPages };
    if (mode === 'Text') {
      const { stats: lines, ...said } = await textDifference([await comparedText(first, 'the original PDF', signal), await comparedText(second, 'the comparison PDF', signal)], { signal });
      return { stats: { ...stats, 'Added lines': lines.Added, 'Removed lines': lines.Removed }, ...said };
    }
    const count = Math.max(first.numPages, second.numPages);
    const [selected] = pages(String(page), count);
    const rows = [], changed = [], missing = [];
    let canvas;
    for (let index = 0; index < count; index++) {
      signal.throwIfAborted();
      progress(`Comparing page ${index + 1} of ${count}…`);
      const [before, after] = await Promise.all([comparisonPage(first, index), comparisonPage(second, index)]), original = before?.canvas, comparison = after?.canvas;
      const width = Math.max(original?.width ?? 0, comparison?.width ?? 0);
      const height = Math.max(original?.height ?? 0, comparison?.height ?? 0);
      const left = onWhite(original, width, height);
      const right = onWhite(comparison, width, height);
      let ctx;
      if (index === selected) {
        canvas = canvasOf(mode === 'Side by side' ? width * 2 + 8 : width, height);
        ctx = canvas.getContext('2d');
      }
      const pixels = difference(left, right, width, height, mode === 'Difference' ? ctx : undefined);
      const resized = original && comparison && Math.max(Math.abs(before.width - after.width), Math.abs(before.height - after.height)) > .5;
      if (!original || !comparison) missing.push(index + 1); else if (pixels || resized) changed.push(index + 1);
      rows.push([index + 1, original && comparison ? [pixels && changedShare(pixels, width * height), resized && 'another page size'].filter(Boolean).join(', ') || 'No difference' : 'Missing page']);
      if (!ctx || mode === 'Difference') continue;
      if (mode === 'Side by side') {
        ctx.drawImage(left.canvas, 0, 0);
        ctx.fillStyle = '#777';
        ctx.fillRect(width, 0, 8, height);
        ctx.drawImage(right.canvas, width + 8, 0);
      } else if (mode === 'Overlay') {
        ctx.drawImage(left.canvas, 0, 0);
        ctx.globalAlpha = .5;
        ctx.drawImage(right.canvas, 0, 0);
        ctx.globalAlpha = 1;
      } else {
        let alternate = false;
        const draw = () => {
          ctx.drawImage(alternate ? right.canvas : left.canvas, 0, 0);
          alternate = !alternate;
        };
        draw();
        // In a recipe nothing tells when the picture is gone, so the view also stops when it was not on the page for a while.
        let away = 0;
        const timer = setInterval(() => { away = canvas.isConnected ? 0 : away + 1; if (away > 20) clearInterval(timer); else draw(); }, 550);
        signal.addEventListener('abort', () => clearInterval(timer), { once: true });
      }
    }
    const shown = view => undrawnBarcodes(view, pages('', view.numPages));
    const note = [pageDifferences(count, changed, missing), barcodeNote(await shown(first), 'the original PDF'), barcodeNote(await shown(second), 'the comparison PDF')].filter(Boolean).join(' ');
    return { canvas, stats, table: { headers: ['Page', 'Changed pixels'], rows }, note };
  } finally { await first.loadingTask.destroy(); await second?.loadingTask.destroy(); }
}, press);
tools['pdf-redact'] = tool('Black out a rectangular area for good: the selected pages become pictures, so nothing is left under it.', [pdf, password, pageField, ...rectangle, color('ink', 'Redaction color', '#000000')], async ({ files, password, pages: range, x, y, width, height, ink }, { progress, signal }) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  const file = requireFile(files, 'PDF');
  let view = await pdfView(file, password);
  try {
    const { PDFName } = await lib();
    const origin = await loadPDF(file, password, signal);
    const reduced = [];
    const selected = new Set(pages(range, view.numPages));
    view = await withTicks(view, origin, selected);
    const safePages = view.numPages - selected.size;
    const { document: output, report } = await assemblePdf(everyPage(origin).map(entry => (selected.has(entry.index) ? standIn(entry, { links: false }) : entry)), { part: true, info: ['Title'], names: false });
    for (const i of selected) {
      signal?.throwIfAborted();
      progress(`Redacting page ${i + 1} of ${view.numPages}…`);
      const { canvas, viewport: { scale } } = await renderPage(view, i, 2);
      if (scale < 2) reduced.push(i + 1);
      if (x + width > canvas.width / scale || y + height > canvas.height / scale) throw new Error(`The rectangle falls outside page ${i + 1}.`);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = ink;
      // Whole points of the picture, so that nothing shines through at the edges.
      const [left, top] = [x, y].map(value => Math.floor(value * scale + .001));
      ctx.fillRect(left, top, Math.ceil((x + width) * scale - .001) - left, Math.ceil((y + height) * scale - .001) - top);
      const data = await imageBlob(canvas, 'PNG');
      const image = await output.embedPng(await data.arrayBuffer());
      const page = output.getPage(i);
      page.drawImage(image, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
    }
    const kept = [output.getTitle() && 'title', output.catalog.has(PDFName.of('Outlines')) && 'bookmarks'].filter(Boolean);
    return {
      ...await savePDF(output, safeName(file) + '-redacted'),
      note: [`Rasterized ${counted(selected.size, 'page')}. ${counted(safePages, 'page was', 'pages were')} copied without redaction.`, kept.length && `The ${kept.join(' and ')} of the file ${kept.join() === 'title' ? 'stays' : 'stay'} readable.`, reducedNote(reduced), barcodeNote(await undrawnBarcodes(view, selected), 'the new file'), assemblyNote(report)].filter(Boolean).join(' '),
    };
  } finally { await view.loadingTask.destroy(); }
}, press);

// The pictures that one drawing operation of pdf.js shows: { id, image, mask, area }, with a reference or the pixels.
function drawnPictures(OPS, operation, args) {
  const held = (data, mask) => (typeof data === 'string' ? { id: data, mask } : { image: data, mask });
  if ([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageXObjectRepeat].includes(operation)) return [held(args[0])];
  if (operation === OPS.paintInlineImageXObjectGroup) return args[1].map(area => ({ image: args[0], area }));
  // Scans are often stored as one bit for each point, which says where the page gets ink.
  const stencils = [OPS.paintImageMaskXObject, OPS.paintImageMaskXObjectRepeat].includes(operation) ? [args[0]] : operation === OPS.paintImageMaskXObjectGroup ? args[0] : [];
  return stencils.map(item => held(typeof item.data === 'string' ? item.data : item, true));
}
function pictureCanvas(source, { mask, area }, ImageKind) {
  const canvas = canvasOf(source.width, source.height);
  const ctx = canvas.getContext('2d');
  if (mask) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
  if (source.bitmap) ctx.drawImage(source.bitmap, 0, 0);
  else {
    const pixels = ctx.createImageData(source.width, source.height);
    const colors = mask ? 0 : source.kind === ImageKind.RGBA_32BPP ? 4 : source.kind === ImageKind.RGB_24BPP ? 3 : 0;
    for (let n = 0; n < pixels.data.length / 4; n++) {
      if (colors) {
        pixels.data[n * 4] = source.data[n * colors]; pixels.data[n * 4 + 1] = source.data[n * colors + 1]; pixels.data[n * 4 + 2] = source.data[n * colors + 2];
        pixels.data[n * 4 + 3] = colors === 4 ? source.data[n * colors + 3] : 255;
      } else {
        const x = n % source.width, y = Math.floor(n / source.width);
        const shade = source.data[y * Math.ceil(source.width / 8) + (x >> 3)] >> (7 - x % 8) & 1 ? 255 : 0;
        pixels.data.set([shade, shade, shade, 255], n * 4);
      }
    }
    ctx.putImageData(pixels, 0, 0);
  }
  if (!area) return canvas;
  const part = canvasOf(area.w, area.h);
  part.getContext('2d').drawImage(canvas, -area.x, -area.y);
  return part;
}
tools['pdf-images'] = tool('Extract embedded raster images from selected PDF pages.', [pdf, password, pageField], async ({ files, password, pages: range }, { signal, progress }) => {
  const file = requireFile(files, 'PDF');
  const document = await pdfView(file, password);
  const { OPS, ImageKind } = await loadPdfjs();
  const extracted = [], unread = new Set();
  const seen = new Set();
  try {
    for (const i of pages(range, document.numPages)) {
      signal?.throwIfAborted();
      progress?.(`Reading page ${i + 1} of ${document.numPages}…`);
      const page = await document.getPage(i + 1);
      const operators = await page.getOperatorList();
      for (const [index, fn] of operators.fnArray.entries()) {
        for (const picture of drawnPictures(OPS, fn, operators.argsArray[index])) {
          const { id } = picture;
          if (id && seen.has(id)) continue;
          if (id) seen.add(id);
          const pool = id?.startsWith('g_') ? page.commonObjs : page.objs;
          const source = id ? await new Promise(resolve => pool.get(id, resolve)) : picture.image;
          if (!source?.width || !source?.height || !(source.bitmap || source.data)) { unread.add(i + 1); continue; }
          extracted.push(download(`page-${i + 1}-image-${extracted.length + 1}.png`, await imageBlob(pictureCanvas(source, picture, ImageKind))));
        }
      }
      page.cleanup();
    }
    return {
      stats: { Images: extracted.length }, files: extracted.length > 4 ? [await zipOutputs('embedded-images', extracted)] : extracted,
      ...(unread.size ? { note: `A picture ${onPages([...unread])} could not be read.` } : {}),
    };
  } finally { await document.loadingTask.destroy(); }
}, press);

const pageSizes = { Letter: [612, 792], A4: [595.28, 841.89], A3: [841.89, 1190.55], Legal: [612, 1008] };
const paper = choice('paper', 'Paper size', Object.keys(pageSizes));
const margin = numbers('margin', 'Margin (points)', 36, 0, 300);
for (const [id, about] of Object.entries({
  'pdf-n-up': 'Put several pages of a PDF on each sheet of the chosen paper, in a grid.',
  'pdf-booklet': 'Arrange pages two to a sheet, in the order for printing on both sides and folding into a booklet.',
  'pdf-resize': 'Fit every page of a PDF onto the chosen paper size.',
  'pdf-margins': 'Shrink every page to fit inside a margin on the chosen paper.',
})) {
  tools[id] = tool(about, [pdf, password, paper, margin, ...(id === 'pdf-n-up' ? [number('columns', 'Columns', 2, { min: 1, max: 8 }), number('rows', 'Rows', 2, { min: 1, max: 8 })] : [])], async ({ files, password, paper, margin, columns = 1, rows = 1 }) => {
    await Promise.all([needPdfPages(), needPdfOpen()]);
    const file = requireFile(files, 'PDF');
    const origin = await loadPDF(file, password);
    const booklet = id === 'pdf-booklet';
    const dimensions = booklet ? [...pageSizes[paper]].reverse() : pageSizes[paper];
    if (booklet) columns = 2;
    const sequence = origin.getPageIndices();
    if (booklet) {
      while (sequence.length % 4) sequence.push(null);
      const normal = [...sequence];
      for (let i = 0; i < normal.length / 4; i++) sequence.splice(i * 4, 4, normal.at(-1 - i * 2), normal[i * 2], normal[i * 2 + 1], normal.at(-2 - i * 2));
    }
    const [w, h] = dimensions;
    const columnWidth = (w - margin * 2) / columns, rowHeight = (h - margin * 2) / rows;
    if (columnWidth <= 0 || rowHeight <= 0) throw new Error('The margins leave no room for content.');
    const sheets = [];
    for (const [i, index] of sequence.entries()) {
      const position = i % (columns * rows);
      if (position === 0) sheets.push({ size: dimensions, place: [] });
      if (index == null) continue;
      const page = pageView(origin.getPage(index));
      const scale = Math.min(columnWidth / page.width, rowHeight / page.height);
      sheets.at(-1).place.push({
        document: origin, index, scale,
        x: margin + position % columns * columnWidth + (columnWidth - page.width * scale) / 2,
        y: h - margin - (Math.floor(position / columns) + 1) * rowHeight + (rowHeight - page.height * scale) / 2,
      });
    }
    const { document, report } = await assemblePdf(sheets);
    return savePDF(document, safeName(file) + '-layout', report);
  }, press);
}
tools['images-to-pdf'] = tool('Put images on the pages of one PDF, with paper size, margins, a title page and a footer.', [files('image/*,.heic,.heif,.svg', true, 'Choose images'), paper, margin, field('title', 'Title page text (optional)'), field('footer', 'Footer text (optional)')], async ({ files, paper, margin, title, footer }, { signal } = {}) => {
  await needPdfText();
  requireFile(files, 'source image');
  const { PDFDocument, rgb } = await lib();
  const output = await PDFDocument.create();
  const type = await pdfText(output, { regular: [footer], bold: [title] });
  // Writes a text in the middle of a page, around the height `at`, or above it with `up`.
  const centre = (page, face, content, { at, up, size, min, height, color }) => {
    const width = page.getWidth() - 48, fitted = face.fit(content.trim(), { width, height, size, min });
    if (!fitted) throw new Error(`The ${up ? 'footer' : 'title'} is too long for one page.`);
    const { lines, leading } = fitted, top = up ? at + (lines.length - 1) * leading : at + ((lines.length - 1) * leading) / 2;
    lines.forEach((line, i) => face.draw(page, line, { x: (page.getWidth() - face.width(line, fitted.size)) / 2, y: top - i * leading, size: fitted.size, color }));
    return top + fitted.size;
  };
  // Returns how far up the page the footer reaches.
  const drawFooter = page => {
    if (!footer?.trim()) return 0;
    return centre(page, type.regular, footer, { at: 14, up: true, size: 9, min: 6, height: page.getHeight() / 4, color: rgb(0.35, 0.35, 0.35) }) + 1;
  };
  if (title?.trim()) {
    const page = output.addPage(pageSizes[paper]);
    centre(page, type.bold, title, { at: page.getHeight() / 2, size: 28, min: 9, height: page.getHeight() * .7, color: rgb(0.1, 0.1, 0.1) });
    drawFooter(page);
  }
  for (const file of files) {
    signal?.throwIfAborted();
    const page = output.addPage(pageSizes[paper]);
    const below = Math.max(margin, drawFooter(page)), room = page.getHeight() - margin - below, across = page.getWidth() - margin * 2;
    if (across < 1 || room < 1) throw new Error('The margins leave no room for content.');
    const image = await embedImage(output, file).catch(error => { throw isMissingPart(error) || error.message.startsWith(file.name) ? error : new Error(`${file.name}: ${error.message}`); });
    const size = image.scaleToFit(across, room);
    page.drawImage(image, { x: (page.getWidth() - size.width) / 2, y: below + (room - size.height) / 2, ...size });
  }
  return savePDF(output, 'images');
}, press);

for (const id of ['pdf-editor', 'pdf-studio', 'pdf-annotate', 'pdf-sign', 'pdf-redact', 'pdf-crop']) {
  tools[id].preview = async values => {
    await Promise.all([needPdfOpen(), needPdfErase(), needPlace()]);
    const file = requireFile(values.files, 'PDF');
    const document = await pictureView(file, values.password);
    try {
      const index = pages(values.pages || '', document.numPages)[0];
      const { canvas, viewport } = await renderPage(document, index, 1.1);
      const beside = !placeless.includes(values.action) && besidePage(values, { width: viewport.width / viewport.scale, height: viewport.height / viewport.scale }, index + 1);
      const planned = !beside && values.action === 'Replace text' && await loadPDF(file, values.password).then(async origin => replacedNote([[index + 1, await eraseText(origin, index, values, { try: true })]], true));
      if (values.width && values.height) {
        const ctx = canvas.getContext('2d');
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = '#db3f55';
        ctx.lineWidth = 2;
        ctx.strokeRect(values.x * viewport.scale, values.y * viewport.scale, values.width * viewport.scale, values.height * viewport.scale);
      }
      return {
        canvas,
        note: [`Page ${index + 1} preview. Click the page to set a new position, then run the tool to export.`, beside, planned, barcodeNote(await undrawnBarcodes(document, [index]))].filter(Boolean).join(' '),
        placement: { scale: viewport.scale },
      };
    } finally { await document.loadingTask.destroy(); }
  };
}

tools['pdf-form-inspector'] = tool('List every AcroForm field in a PDF: name, type, current value, and options.', [pdf, password], async ({ files, password: key }, { signal }) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  const file = requireFile(files, 'PDF');
  const pdfLib = await lib();
  const doc = await loadPDF(file, key, signal);
  const form = doc.getForm();
  const rows = form.getFields().map(entry => {
    const type = fieldType(entry, pdfLib);
    let value = '', options = '';
    if (type === 'Text') value = storedText(entry.acroField.getValue());
    else if (type === 'Checkbox') {
      const boxes = boxValues(entry, pdfLib), ticked = tickedBoxes(entry, pdfLib);
      value = !ticked.length ? 'Unchecked' : boxes.length > 1 ? ticked.join(', ') : 'Checked';
      if (boxes.length > 1) options = boxes.map(box => box.label).join(', ');
    }
    else if (type === 'Radio group') value = tickedBoxes(entry, pdfLib).join(', ');
    else if (type === 'Dropdown' || type === 'List box') value = entry.acroField.getValues().map(storedText).join(', ');
    if (['Dropdown', 'Radio group', 'List box'].includes(type)) options = entry.getOptions().join(', ');
    return { name: entry.getName(), type, value, options };
  });
  const json = JSON.stringify(rows, null, 2);
  return { stats: { Fields: rows.length }, table: { headers: ['Field', 'Type', 'Value', 'Options'], rows: rows.map(row => [row.name, row.type, row.value, row.options]) }, text: json, files: [download('form-fields.json', json, 'application/json')] };
});
tools['pdf-form-filler'] = tool('Fill the form fields of a PDF from "name=value" lines. Use yes or no for checkboxes, and one of the options for lists and for fields with several boxes.', [pdf, password, text('valuesToFill', 'Field values, one name=value per line', 'name=LocalKit User\ncity=Chicago')], async ({ files, password: key, valuesToFill }, { signal }) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  const file = requireFile(files, 'PDF');
  const doc = await loadPDF(file, key, signal);
  const pdfLib = await lib();
  const fields = doc.getForm().getFields();
  if (!fields.length) return { stats: { Fields: 0 }, text: '', note: 'This PDF has no AcroForm fields to fill.' };
  const names = fields.map(entry => entry.getName()).sort((a, b) => b.length - a.length);
  // What stands behind the equals sign, if the line begins with this name.
  const valueOf = (line, name) => (name && line.startsWith(name) ? line.slice(name.length).match(/^\s*=(.*)$/s)?.[1] : undefined);
  const assignments = new Map(), unknown = [];
  for (const raw of (valuesToFill || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    // A name can hold an equals sign itself, so the names of the form are tried first.
    // Then without the spaces around them, which the table does not show.
    const [known, given] = [[raw, name => name], [line, name => name], [line, name => name.trim()]]
      .flatMap(([from, form]) => names.map(name => [name, valueOf(from, form(name))])).find(([, value]) => value !== undefined) || [];
    const eq = line.indexOf('=');
    if (known) assignments.set(known, given.trim());
    else unknown.push([eq > 0 ? line.slice(0, eq).trim() : line, '—', eq > 0 ? 'No field has this name' : 'Not in the form name=value']);
  }
  const rows = fields.map(entry => {
    const name = entry.getName();
    let state = 'Not provided';
    try { if (assignments.has(name)) state = setField(entry, assignments.get(name), pdfLib); } catch (error) { state = 'Failed: ' + error.message; }
    return [name, fieldType(entry, pdfLib), state];
  });
  const note = unknown.length && `${counted(unknown.length, 'line')} did not match a field: ${quoted(unknown.map(([name]) => name))}.`;
  return { ...await savePDF(doc, basename(file.name) + '-filled', null, note), table: { headers: ['Field', 'Type', 'Result'], rows: [...rows, ...unknown] } };
});
tools['pdf-metadata-editor'] = tool('Set or clear document information (title, author, subject, keywords) and remove XMP.', [pdf, password, choice('mode', 'Mode', ['Set provided values', 'Clear all']), field('title', 'Title'), field('author', 'Author'), field('subject', 'Subject'), field('keywords', 'Keywords (comma-separated)')], async ({ files, password: key, mode, title, author, subject, keywords }, { signal }) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  const file = requireFile(files, 'PDF');
  const doc = await loadPDF(file, key, signal);
  const pageCount = doc.getPageCount();
  await removeMetadata(doc, { info: mode === 'Clear all' });
  if (mode !== 'Clear all') {
    if (title.trim()) doc.setTitle(title);
    if (author.trim()) doc.setAuthor(author);
    if (subject.trim()) doc.setSubject(subject);
    if (keywords.trim()) doc.setKeywords([keywords.split(',').map(value => value.trim()).filter(Boolean).join(', ')]);
  }
  const now = Object.fromEntries(Object.entries(documentInfo(doc)).map(([name, value]) => [name, value || '—']));
  return { ...await savePDF(doc, basename(file.name) + '-metadata'), stats: { ...now, Mode: mode, Pages: pageCount } };
});
tools['pdf-linearize'] = tool('Rebuild a PDF for fast web viewing with QPDF linearization.', [pdf, password], async ({ files, password: key }, { signal }) => {
  await needPdfOpen();
  const file = requireFile(files, 'PDF');
  const { output: bytes } = await runQpdf(file, [...(key ? [`--password=${key}`] : []), '--linearize', '/input.pdf', '/output.pdf'], { signal });
  return { stats: { 'Input bytes': file.size, 'Output bytes': bytes.length }, files: [pdfDownload(basename(file.name) + '-linearized', bytes)] };
});
// The parts of a PDF between its top-level bookmarks as { title, from, to, front }, with page numbers from 0. Pages before
// the first bookmark form a part of their own.
async function bookmarkParts(file, key) {
  const view = await pdfView(file, key);
  try {
    const outline = await view.getOutline();
    if (!outline?.length) throw new Error('This PDF has no bookmarks to split on.');
    const starts = [];
    for (const item of outline) {
      const dest = typeof item.dest === 'string' ? await view.getDestination(item.dest).catch(() => null) : item.dest;
      const page = typeof dest?.[0] === 'number' ? dest[0] : dest?.[0] ? await view.getPageIndex(dest[0]).catch(() => -1) : -1;
      if (page >= 0 && page < view.numPages) starts.push({ title: item.title.trim() || `Page ${page + 1}`, from: page });
    }
    if (!starts.length) throw new Error('None of the bookmarks point at pages in this PDF.');
    const parts = starts.sort((a, b) => a.from - b.from).filter((item, i) => !i || item.from !== starts[i - 1].from);
    if (parts[0].from) parts.unshift({ title: 'front-matter', from: 0, front: true });
    const skipped = outline.length - starts.length;
    return {
      parts: parts.map((item, i) => ({ ...item, to: (parts[i + 1]?.from ?? view.numPages) - 1 })), bookmarks: starts.length, total: view.numPages,
      notes: [parts[0].front && `The first bookmark leads to page ${parts[1].from + 1}. The pages before it are in the file that starts with 00.`, skipped && `${counted(skipped, 'bookmark leads', 'bookmarks lead')} to no page of this PDF and ${skipped === 1 ? 'was' : 'were'} not used.`],
    };
  } finally { await view.loadingTask.destroy().catch(() => {}); }
}
// The number of a part and its title in a form that file names can have, in any alphabet.
const partName = ({ title, front }, i, first) => `${String(i + (first.front ? 0 : 1)).padStart(2, '0')}-${[...title.normalize('NFC').replaceAll(/[^\p{L}\p{M}\p{N}_.-]+/gu, '-')].slice(0, 40).join('') || (front ? '' : 'part')}`;
tools['pdf-insert-pages'] = tool('Insert pages from a second PDF at a chosen position.', [pdf, { ...pdf, id: 'insert', label: 'Choose PDF to insert' }, password, number('position', 'Insert before page (1 = start)', 1, { min: 1 })], async ({ files, insert, password: key, position }, { signal }) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  const base = await loadPDF(requireFile(files, 'PDF'), key, signal);
  const extra = await loadPDF(requireFile(insert, 'PDF to insert'), key, signal);
  const at = Math.min(base.getPageCount(), Math.max(0, Number(position) - 1));
  const own = everyPage(base);
  const { document, report } = await assemblePdf([...own.slice(0, at), ...everyPage(extra), ...own.slice(at)], { main: base });
  return savePDF(document, basename(files[0].name) + '-inserted', report);
});
tools['pdf-stamp-overlay'] = tool('Stamp the first page of one PDF onto every page of another. On pages of another shape the stamp keeps its proportions and is centered.', [pdf, { ...pdf, id: 'stamp', label: 'Choose stamp PDF (first page)' }, password], async ({ files, stamp, password: key }, { signal }) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  const base = await loadPDF(requireFile(files, 'PDF'), key, signal);
  const stampDoc = await loadPDF(requireFile(stamp, 'stamp PDF'), key, signal);
  const stamped = await embedView(base, stampDoc, 0);
  for (const page of base.getPages()) await drawOnView(page, view => {
    const scale = Math.min(view.width / stamped.width, view.height / stamped.height), width = stamped.width * scale, height = stamped.height * scale;
    stamped.draw(page, { x: (view.width - width) / 2, y: (view.height - height) / 2, width, height });
  });
  return savePDF(base, basename(files[0].name) + '-stamped', stamped.report);
});
function setOutline(doc, entries, pages, pdfLib) {
  const { PDFDict, PDFArray, PDFName, PDFNumber, PDFHexString } = pdfLib;
  const context = doc.context;
  const outlineDict = PDFDict.withContext(context);
  const outlineRef = context.register(outlineDict);
  const items = entries.map((entry, index) => {
    const dict = PDFDict.withContext(context);
    const ref = context.register(dict);
    dict.set(PDFName.of('Title'), PDFHexString.fromText(entry.title));
    const dest = PDFArray.withContext(context);
    const [left, top] = pageView(pages[entry.page]).toFile(0, 0);
    dest.push(pages[entry.page].ref);
    dest.push(PDFName.of('XYZ'));
    dest.push(PDFNumber.of(left));
    dest.push(PDFNumber.of(top));
    dest.push(PDFNumber.of(0));
    dict.set(PDFName.of('Dest'), dest);
    dict.set(PDFName.of('Parent'), outlineRef);
    return { ref, dict };
  });
  items.forEach((item, index) => {
    if (index > 0) item.dict.set(PDFName.of('Prev'), items[index - 1].ref);
    if (index < items.length - 1) item.dict.set(PDFName.of('Next'), items[index + 1].ref);
  });
  outlineDict.set(PDFName.of('Type'), PDFName.of('Outlines'));
  outlineDict.set(PDFName.of('First'), items[0].ref);
  outlineDict.set(PDFName.of('Last'), items.at(-1).ref);
  outlineDict.set(PDFName.of('Count'), PDFNumber.of(entries.length));
  doc.catalog.set(PDFName.of('Outlines'), outlineRef);
  return items.length;
}
tools['pdf-outline-editor'] = tool('Replace the bookmarks of a PDF from "Title | page" lines.', [pdf, password, text('outline', 'Bookmarks', 'Introduction | 1\nGetting started | 2\nAppendix | 3')], async ({ files, password: key, outline }, { signal }) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  const file = requireFile(files, 'PDF');
  const doc = await loadPDF(file, key, signal);
  const pdfLib = await lib();
  const count = doc.getPageCount();
  const entries = (outline || '').split(/\r?\n/).flatMap((line, i) => {
    if (!line.trim()) return [];
    // The title can hold the sign itself, so the last one counts.
    const bar = line.lastIndexOf('|'), title = line.slice(0, Math.max(0, bar)).trim(), pageText = line.slice(bar + 1).trim();
    const fail = reason => { throw new Error(`Line ${i + 1}, “${line.trim()}”: ${reason}`); };
    if (bar < 0) fail('write the title, then | and the page number.');
    if (!title) fail('the title is missing.');
    if (!/^\d+$/.test(pageText)) fail(`“${pageText}” is not a page number. Use a whole number after the last |.`);
    const page = Number(pageText);
    if (page < 1 || page > count) fail(`this PDF has ${counted(count, 'page')}.`);
    return [{ title, page: page - 1 }];
  });
  if (!entries.length) throw new Error('Enter bookmark lines in the form "Title | page".');
  const made = setOutline(doc, entries, doc.getPages(), pdfLib);
  return { ...await savePDF(doc, basename(file.name) + '-bookmarked'), stats: { Pages: count, Bookmarks: made } };
});
tools['pdf-text-diff'] = tool('Compare the text of two PDFs word by word and mark what was added and removed.', [pdf, { ...pdf, id: 'other', label: 'Choose second PDF' }, password], async ({ files, other, password: key }, { signal }) => {
  const [leftFile, rightFile] = [requireFile(files, 'first PDF'), requireFile(other, 'second PDF')];
  const extract = async (file, name) => {
    const view = await pdfView(file, key);
    try { return await comparedText(view, name, signal); }
    finally { await view.loadingTask.destroy().catch(() => {}); }
  };
  const sides = await Promise.all([extract(leftFile, 'the first PDF'), extract(rightFile, 'the second PDF')]), [left, right] = sides.map(({ text }) => text);
  // Texts with little in common take very long to compare word by word.
  const { stats, ...said } = await textDifference(sides, { mode: 'Loose words', seconds: 10, signal });
  return { ...said, stats: { ...stats, 'First words': countWords(left), 'Second words': countWords(right) }, files: [download('first.txt', left, 'text/plain'), download('second.txt', right, 'text/plain')] };
});
tools['pdf-security-sanitizer'] = tool('Remove JavaScript, launch actions, and auto-open actions from a PDF.', [pdf, password, toggle('removeAttachments', 'Also remove attached files', true)], async ({ files, password: key, removeAttachments: dropFiles = true }, { signal }) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  const file = requireFile(files, 'PDF');
  const doc = await loadPDF(file, key, signal);
  const removed = await removeScripts(doc);
  const attached = dropFiles ? await removeAttachments(doc) : 0;
  const parts = [[removed.scripts, 'script'], [removed.programs, 'program start'], [removed.submissions, 'form submission'], [removed.imports, 'data import'], [removed.media, 'media action'], [removed.automatic, 'automatic action'], [attached, 'attached file']]
    .filter(([count]) => count).map(([count, name]) => `${count} ${name}${count === 1 ? '' : 's'}`);
  return {
    ...await savePDF(doc, basename(file.name) + '-sanitized'),
    note: `${parts.length ? `Removed: ${parts.join(', ')}.` : 'Nothing had to be removed.'} Document information${dropFiles ? ' was' : ' and attached files were'} left in place. Use the metadata editor or remover for ${dropFiles ? 'it' : 'the information'}.`,
  };
});
const sheetSide = 16384, sheetPixels = 64000000, sheetPad = 12, sheetLabel = 22;
tools['pdf-contact-sheet'] = tool('Tile page thumbnails of a PDF onto one sheet image, or onto several if there are many pages.', [pdf, password, number('columns', 'Columns', 4, { min: 1, max: 12 }), number('scale', 'Thumbnail scale', 0.45, { min: 0.05, max: 2, step: 'any' })], async ({ files, password: key, columns, scale }, { signal, progress }) => {
  const file = requireFile(files, 'PDF');
  const view = await pictureView(file, key);
  try {
    const cols = Math.min(Number(columns), 12);
    const sizes = [];
    for (let index = 0; index < view.numPages; index++) { const { width, height } = (await view.getPage(index + 1)).getViewport({ scale: 1 }); sizes.push([width, height]); }
    const layout = scale => {
      const cellW = Math.ceil(Math.max(...sizes.map(size => size[0])) * scale), cellH = Math.ceil(Math.max(...sizes.map(size => size[1])) * scale);
      const width = cols * (cellW + sheetPad) + sheetPad, row = cellH + sheetPad + sheetLabel;
      return { scale, cellW, cellH, width, row, rows: width > sheetSide ? 0 : Math.floor((Math.min(sheetSide, sheetPixels / width) - sheetPad) / row) };
    };
    // A sheet has at least one row. If not even that fits, the thumbnails get smaller.
    let plan = layout(Number(scale));
    while (plan.rows < 1) plan = layout(plan.scale * .95);
    const { cellW, cellH, width, row } = plan, perSheet = plan.rows * cols;
    const name = basename(file.name) + '-contact-sheet', sheets = Math.ceil(sizes.length / perSheet), results = [];
    let first;
    for (let sheet = 0; sheet < sheets; sheet++) {
      const from = sheet * perSheet, count = Math.min(perSheet, sizes.length - from);
      const canvas = canvasOf(width, Math.ceil(count / cols) * row + sheetPad);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < count; i++) {
        const index = from + i;
        signal?.throwIfAborted();
        progress?.(`Drawing page ${index + 1} of ${sizes.length}…`);
        const { canvas: thumb, page } = await renderPage(view, index, plan.scale);
        const x = sheetPad + i % cols * (cellW + sheetPad), y = sheetPad + Math.floor(i / cols) * row;
        const left = x + Math.floor((cellW - thumb.width) / 2), top = y + Math.floor((cellH - thumb.height) / 2);
        ctx.drawImage(thumb, left, top);
        ctx.strokeStyle = '#cccccc'; ctx.strokeRect(left, top, thumb.width, thumb.height);
        ctx.fillStyle = '#333333'; ctx.font = 'bold 15px sans-serif';
        const label = 'Page ' + (index + 1);
        ctx.fillText(ctx.measureText(label).width < cellW ? label : String(index + 1), x + 4, y + cellH + 17, cellW);
        page.cleanup();
      }
      results.push(await imageResult(canvas, sheets > 1 ? `${name}-${sheet + 1}` : name));
      first ??= canvas;
    }
    const notes = [
      sheets > 1 && `One image cannot hold all pages at this size, so there are ${sheets} sheets. For fewer sheets choose a smaller thumbnail scale.`,
      barcodeNote(await undrawnBarcodes(view, sizes.keys())),
      plan.scale < Number(scale) && `The thumbnails were drawn at scale ${plan.scale.toFixed(2)}, because larger ones would not fit into one image. Fewer columns leave more room.`,
    ].filter(Boolean).join(' ');
    return {
      ...(sheets > 1 ? { canvas: first } : {}), stats: { ...results[0].stats, ...(sheets > 1 ? { Sheets: sheets } : {}), Pages: sizes.length },
      files: results.flatMap(result => result.files), ...(notes ? { note: notes } : {}),
    };
  } finally { await view.loadingTask.destroy().catch(() => {}); }
});
tools['crop-marks'] = tool('Add printer crop marks around each page. The sheet grows to make room for them, and the page keeps its size.', [pdf, password, number('length', 'Mark length (mm)', 8, { min: 2, max: 40, step: 'any' }), number('offset', 'Offset from trim (mm)', 3, { min: 0, max: 20, step: 'any' })], async ({ files, password: key, length, offset }, { signal }) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  const file = requireFile(files, 'PDF');
  const doc = await loadPDF(file, key, signal);
  const { rgb } = await lib();
  const mm = 72 / 25.4, markLength = Number(length) * mm;
  let grown = 0;
  for (const page of new Map(doc.getPages().map(page => [page.node, page])).values()) {
    const seen = pageView(page), shown = { x: 0, y: 0, width: seen.width, height: seen.height };
    // A page made for print can already say where it is cut. What lies outside of that is the bleed, and stays free of marks.
    const box = page.getTrimBox(), [a, b] = [seen.toView(box.x, box.y), seen.toView(box.x + box.width, box.y + box.height)];
    const [left, right] = [a[0], b[0]].sort((m, n) => m - n).map(value => clamp(value, 0, seen.width)), [top, bottom] = [a[1], b[1]].sort((m, n) => m - n).map(value => clamp(value, 0, seen.height));
    const trim = right - left > 1 && bottom - top > 1 ? { x: left, y: top, width: right - left, height: bottom - top } : shown;
    const gap = Math.max(Number(offset) * mm, trim.x, trim.y, seen.width - trim.x - trim.width, seen.height - trim.y - trim.height), room = gap + markLength;
    grown = Math.max(grown, trim.width + 2 * room - seen.width);
    await clipPage(page, seen.areaToFile(shown));
    const outer = { x: trim.x - room, y: trim.y - room, width: trim.width + 2 * room, height: trim.height + 2 * room };
    for (const [name, area] of [['MediaBox', outer], ['CropBox', outer], ['BleedBox', shown], ['TrimBox', trim]]) { const { x, y, width, height } = seen.areaToFile(area); page[`set${name}`](x, y, width, height); }
    await drawOnView(page, () => {
      const line = (x, y, x2, y2) => page.drawLine({ start: { x, y }, end: { x: x2, y: y2 }, color: rgb(0, 0, 0), thickness: .5 });
      for (const [x, outwardX] of [[room, -1], [room + trim.width, 1]]) for (const [y, outwardY] of [[room, -1], [room + trim.height, 1]]) {
        line(x + outwardX * gap, y, x + outwardX * room, y);
        line(x, y + outwardY * gap, x, y + outwardY * room);
      }
    });
  }
  return savePDF(doc, basename(file.name) + '-cropmarks', null, `The sheets are ${(grown / mm).toFixed(0)} mm wider and higher than the pages, to make room for the marks. Print them at 100% and cut along the marks.`);
});

// Text or a PDF from the blocks that readOdt() or readRtf() found, with the textStyles() that has marked them for a PDF.
async function documentResult(file, { blocks, stats = {}, note, preview, styles, struck, links, lost }, { mode, docTitle, headerText, logoImage, watermarkImage, watermarkText, watermarkOpacity, footerText, accent }, signal) {
  const name = basename(file.name), notes = [note];
  const result = { stats: { ...stats, Words: blocksWords(blocks) } };
  if (mode === 'PDF') {
    const [title, header, heading, watermark, footer] = [docTitle, headerText, name, watermarkText, footerText].map(text => withoutMarks(text || '').trim());
    notes.push(linksNote({ links, lost }));
    const bytes = await documentPDF([
      { type: 'heading', text: title || heading, size: 20 }, ...(header ? [{ type: 'muted', text: header }] : []), ...blocksForPDF(blocks),
    ], { paper: 'A4', title: title || heading, styles, brand: await brandFrom({ logoImage, watermarkImage, watermarkText: watermark, watermarkOpacity, footerText: footer, accent }, { paper: 'A4' }), warn: message => notes.push(message), signal });
    result.files = [download(name + '.pdf', bytes, 'application/pdf')];
  } else {
    if (struck) notes.push('Some text is struck through in the file. Here it stands like all other text. The mode PDF shows the lines.');
    const text = blocksText(blocks);
    Object.assign(result, { text, files: [download(name + '.txt', text, 'text/plain')], ...(preview ? { html: blocksMarkup(blocks) } : {}) });
  }
  const said = notes.filter(Boolean).join(' ');
  return said ? { ...result, note: said } : result;
}
tools['odt-studio'] = tool('Read an OpenDocument (.odt) file as text or PDF.', [files('.odt', false, 'Choose an .odt file'), choice('mode', 'Mode', ['Text and preview', 'PDF']), field('docTitle', 'PDF title (blank for file name)'), ...brandFields], async ({ files, ...options }, { signal } = {}) => {
  await Promise.all([needOdt(), needTextBlocks(), needTextStyles(), needZip()]);
  const file = requireFile(files, 'ODT file');
  const zip = await openZip(file, { kind: 'an ODT file' }), { entries } = zip, { TextWriter } = await import('@zip.js/zip.js');
  const parts = {};
  try {
    const part = async name => entries.find(item => item.filename === name)?.getData(new TextWriter(), { useWebWorkers: false });
    if (/encryption-data/.test(await part('META-INF/manifest.xml') || '') || entries.some(item => item.filename === 'encrypted-package')) throw new Error('This ODT file is protected with a password. Save a copy without a password in your word processor and choose that.');
    for (const name of ['content', 'styles']) {
      const xml = await part(name + '.xml');
      if (xml === undefined) { if (name === 'content') throw new Error('This ODT package has no content.xml.'); continue; }
      const document = new DOMParser().parseFromString(xml, 'text/xml');
      if (!document.querySelector('parsererror')) parts[name] = document;
      else if (name === 'content') throw new Error('The ODT content.xml could not be parsed.');
    }
  } finally { await zip.close(); }
  const styles = options.mode === 'PDF' ? textStyles() : undefined, { blocks, paragraphs, ...counts } = readOdt(parts.content, parts.styles, styles);
  if (!blocks.length) throw new Error('No readable text was found in this ODT file.');
  return documentResult(file, { ...counts, blocks, styles, stats: { Paragraphs: paragraphs }, note: leftOutNote(counts), preview: true }, options, signal);
});
tools['rtf-converter'] = tool('Convert an RTF file to text or PDF.', [files('.rtf', false, 'Choose an RTF file'), choice('mode', 'Mode', ['Text', 'PDF']), field('docTitle', 'PDF title (blank for file name)'), ...brandFields], async ({ files, ...options }, { signal } = {}) => {
  await Promise.all([needRtf(), needTextBlocks(), needTextStyles()]);
  const file = requireFile(files, 'RTF file');
  const bytes = await bytesOf(file);
  if (!isRtf(bytes)) throw new Error('This file does not start with {\\rtf. It may not be an RTF file.');
  const styles = options.mode === 'PDF' ? textStyles() : undefined, { blocks, unread, ...counts } = readRtf(bytes, styles);
  if (!blocks.length) throw new Error('No readable text was found in this RTF file.');
  const note = [leftOutNote(counts), unread.length && `Some letters may be wrong, because this browser cannot read the character set ${unread.join(', ')} of this file.`].filter(Boolean).join(' ');
  return documentResult(file, { ...counts, blocks, styles, note }, options, signal);
});
tools['epub-builder'] = tool('Make an EPUB 3 e-book from Markdown chapters and an optional cover image.', [text('title', 'Book title', 'My Book'), text('author', 'Author', 'LocalKit'), { ...text('chapters', 'Chapters (Markdown, each # heading starts a chapter)', '# Chapter One\n\nHello from LocalKit.\n\n# Chapter Two\n\nA second chapter.'), receives: true }, files('image/*,.svg', false, 'Cover image (optional)', 'cover'), field('language', 'Language code (blank to go by the alphabet)', '', 'text', { placeholder: 'en, de, pt-BR' })], async ({ title, author, chapters, cover, language }, context) => {
  await needPdfImage();
  const { languageOf, makeEpub } = await import('../shared/epub.js');
  const name = title.replace(/\s+/g, ' ').trim() || 'Untitled', stated = (language || '').trim();
  let tongue;
  try { [tongue] = stated ? Intl.getCanonicalLocales(stated) : [languageOf(`${name} ${chapters}`)]; } catch { throw new Error('Enter the language as a short code such as en, de or pt-BR.'); }
  const book = await makeEpub({ title: name, author: author.replace(/\s+/g, ' ').trim() || 'Unknown', language: tongue, markdown: chapters, cover: cover?.[0] ? await pictureForPDF(cover[0], 'The cover image', { keepProfile: true }) : null }, context);
  const note = [await frontmatterNote(chapters, context), book.missing && `${book.missing === 1 ? '1 picture is' : book.missing + ' pictures are'} left out. The book can only hold pictures that are part of the text as data: addresses.`].filter(Boolean).join(' ');
  return { ...(note ? { note } : {}), stats: { Chapters: book.titles.length, Title: name }, files: [download(`${slug(name, { max: 200, fallback: 'book' })}.epub`, book.blob, 'application/epub+zip')] };
});
// Chapters are XHTML, where <title/> is a complete element. Damaged ones are read as HTML.
function chapterBody(raw) {
  const page = new DOMParser().parseFromString('', 'text/html');
  const strict = new DOMParser().parseFromString(raw, 'application/xhtml+xml');
  const body = strict.getElementsByTagName('parsererror').length ? null : strict.getElementsByTagNameNS('*', 'body')[0];
  if (!body) checkMarkup(raw);
  if (!body) return new DOMParser().parseFromString(raw.replace(/<(title|script|style|textarea|iframe|noscript|a|div|span|p)\b(?<!<(?:title|script|style|textarea|iframe|noscript|a|div|span|p)\b[^>]*?<(?:title|script|style|textarea|iframe|noscript|a|div|span|p))([^>]*)\/>/gi, '<$1$2></$1>'), 'text/html').body;
  page.body.append(...[...body.childNodes].map(node => page.importNode(node, true)));
  if (body.id) { const anchor = page.createElement('a'); anchor.id = body.id; page.body.prepend(anchor); }
  return page.body;
}
// The title and the authors that the package file of a book names, each '' if it names none. Translators and others count
// only where no author is named. A second title is mostly a subtitle or the name of a series.
function bookNames(packageFile) {
  const named = name => [...packageFile.getElementsByTagNameNS('http://purl.org/dc/elements/1.1/', name)].filter(node => node.textContent.trim());
  const all = (node, property) => (node.id ? [...packageFile.getElementsByTagNameNS('*', 'meta')].filter(meta => meta.getAttribute('refines') === '#' + node.id && meta.getAttribute('property') === property).map(meta => meta.textContent.trim()) : []);
  const words = node => node.textContent.replace(/\s+/g, ' ').trim();
  const titles = named('title'), people = named('creator');
  // One person can have several roles.
  const isAuthor = node => {
    const roles = [node.getAttribute('opf:role') || node.getAttributeNS('http://www.idpf.org/2007/opf', 'role'), ...all(node, 'role')].filter(Boolean);
    return !roles.length || roles.some(role => role.trim().toLowerCase() === 'aut');
  };
  const authors = people.filter(isAuthor), title = titles.find(node => all(node, 'title-type')[0] === 'main') || titles[0];
  return { title: title ? words(title) : '', authors: [...new Set((authors.length ? authors : people).map(words))].join(', ') };
}
tools['epub-reader'] = tool('Read an EPUB e-book in a preview, or export its full text.', [files('.epub', false, 'Choose an EPUB file'), choice('mode', 'Mode', ['Read preview', 'Export text'])], async ({ files, mode }, { progress }) => {
  await Promise.all([needRender(), needZip()]);
  const file = requireFile(files, 'EPUB file');
  const zip = await openZip(file, { kind: 'an EPUB file' }), { TextWriter, Data64URIWriter } = await import('@zip.js/zip.js');
  try {
    const byName = new Map(zip.entries.map(entry => [entry.filename, entry]));
    const container = byName.get('META-INF/container.xml');
    if (!container) throw new Error('This is not an EPUB file (no META-INF/container.xml).');
    const containerText = await container.getData(new TextWriter());
    const containerDoc = new DOMParser().parseFromString(containerText, 'text/xml');
    const rootfile = containerDoc.querySelector('rootfile')?.getAttribute('full-path');
    if (!rootfile || !byName.get(rootfile)) throw new Error('The EPUB package document was not found.');
    const opfDoc = new DOMParser().parseFromString(await byName.get(rootfile).getData(new TextWriter()), 'text/xml');
    const inBook = (from, address) => {
      const base = 'http://book.invalid/' + from.split('/').map(encodeURIComponent).join('/');
      const url = URL.canParse(address, base) && new URL(address, base);
      if (!url || url.host !== 'book.invalid') return {};
      let path = url.pathname.slice(1);
      try { path = decodeURIComponent(path); } catch { /* Keep the raw path. */ }
      return { path, fragment: url.hash.slice(1) };
    };
    const { title, authors } = bookNames(opfDoc);
    const items = [...opfDoc.querySelectorAll('manifest item')].map(item => ({ id: item.getAttribute('id'), type: item.getAttribute('media-type') || '', path: inBook(rootfile, item.getAttribute('href') || '').path }));
    const manifest = new Map(items.map(item => [item.id, item.path])), typeOf = new Map(items.map(item => [item.path, item.type]));
    const spineRefs = [...opfDoc.querySelectorAll('spine itemref')].map(item => item.getAttribute('idref')).filter(Boolean);
    const chapterOf = new Map(spineRefs.map((ref, i) => [manifest.get(ref), i + 1]).filter(([path]) => path));
    const pictures = new Map();
    const entryAt = path => path && (byName.get(path) || byName.get(encodeURI(path)));
    const picture = path => {
      if (!pictures.has(path)) {
        const entry = entryAt(path), type = (typeOf.get(path) || attachMime(path || '')).toLowerCase();
        pictures.set(path, entry && type.startsWith('image/') ? entry.getData(new Data64URIWriter(type)).catch(() => '') : '');
      }
      return pictures.get(path);
    };
    const chaptersHtml = [], chaptersText = [], unread = [];
    // Books from shops can be encrypted. Fonts often are, which does not matter here.
    const encryption = byName.get('META-INF/encryption.xml');
    const locked = new Set(encryption ? [...new DOMParser().parseFromString(await encryption.getData(new TextWriter()), 'text/xml').getElementsByTagNameNS('*', 'CipherReference')].map(node => inBook('x', node.getAttribute('URI') || '').path) : []);
    for (const [i, ref] of spineRefs.entries()) {
      const path = manifest.get(ref), entry = entryAt(path);
      progress?.(`Reading chapter ${i + 1} of ${spineRefs.length}…`);
      if (locked.has(path)) throw new Error('This book is copy-protected. Only the reading program of its shop can open it.');
      const raw = await entry?.getData(new TextWriter()).catch(() => '') || '';
      if (!raw.trim()) { unread.push(i + 1); continue; }
      const body = chapterBody(raw);
      if (mode === 'Export text') { chaptersText.push(await htmlToMarkdown(body, { plain: true })); continue; }
      const bodyHtml = await showHtml(body, {
        ids: `c${i + 1}-`,
        link: href => {
          const { path: target, fragment } = inBook(path, href), chapter = chapterOf.get(target);
          return chapter && `#c${chapter}${fragment ? '-' + fragment : ''}`;
        },
        picture: address => picture(inBook(path, address).path),
      });
      chaptersHtml.push(`<section id="doc-c${i + 1}"><h2>Chapter ${i + 1}</h2>${bodyHtml}</section>`);
    }
    if (!chaptersHtml.length && !chaptersText.length) throw new Error('No readable spine chapters were found in this EPUB.');
    const read = spineRefs.length - unread.length, note = unread.length && `Not found in the file or empty: chapter ${unread.join(', ')}.`;
    if (mode === 'Export text') {
      const chapters = chaptersText.filter(part => part.trim()).join('\n\n') + '\n', names = [title, authors].filter(Boolean).join('\n');
      const text = (names && names + '\n\n') + chapters;
      return { ...(note ? { note } : {}), stats: { Chapters: read, Words: countWords(chapters) }, text, files: [download(basename(file.name) + '.txt', text, 'text/plain')] };
    }
    const names = `${title && `<h1>${escape(title)}</h1>`}${authors && `<p>${escape(authors)}</p>`}`;
    return { ...(note ? { note } : {}), html: (names && `<header>${names}</header>\n`) + chaptersHtml.join('\n'), stats: { Chapters: read } };
  } finally { await zip.close(); }
});
const attachMime = name => {
  const ext = name.split('.').pop()?.toLowerCase(), office = 'application/vnd.openxmlformats-officedocument.', open = 'application/vnd.oasis.opendocument.';
  return {
    txt: 'text/plain', md: 'text/markdown', html: 'text/html', json: 'application/json', xml: 'application/xml', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', csv: 'text/csv', zip: 'application/zip',
    docx: office + 'wordprocessingml.document', xlsx: office + 'spreadsheetml.sheet', pptx: office + 'presentationml.presentation', odt: open + 'text', ods: open + 'spreadsheet', odp: open + 'presentation', rtf: 'application/rtf', doc: 'application/msword', xls: 'application/vnd.ms-excel',
    yaml: 'application/yaml', yml: 'application/yaml', ics: 'text/calendar', eml: 'message/rfc822', mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', tif: 'image/tiff', tiff: 'image/tiff',
  }[ext] || 'application/octet-stream';
};
tools['pdf-attach-files'] = tool('Embed files into a PDF as attachments.', [
  pdf, password, files('*/*', true, 'Files to attach', 'attachments'),
], async ({ files: chosen, attachments, password: key }, { signal }) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  const file = requireFile(chosen);
  const list = attachments?.length ? attachments : [];
  if (!list.length) throw new Error('Choose at least one file to attach.');
  const document = await loadPDF(file, key, signal);
  const added = [];
  for (const item of list) added.push({ name: item.name || 'attachment', data: await bytesOf(item), type: attachMime(item.name) });
  const names = await attachFiles(document, added);
  const renamed = names.flatMap((name, i) => (name === added[i].name ? [] : [`“${added[i].name}” is attached as “${name}”`]));
  return {
    ...await savePDF(document, safeName(file).replace(/\.pdf$/i, '') + '-attached', null, renamed.length && `The name was taken, so ${renamed.join(', and ')}.`),
    stats: { Pages: document.getPageCount(), Attached: list.length, Files: names.join(', ') },
  };
});
tools['pdf-scale-pages'] = tool('Scale page content up or down inside the original page size.', [
  pdf, password, pageField, number('scale', 'Scale (%)', 50, { min: 1, max: 500, step: 'any' }),
], async ({ files: chosen, password: key, pages: range, scale }, { signal, progress }) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  const file = requireFile(chosen);
  const source = await loadPDF(file, key, signal);
  const count = source.getPageCount();
  const selected = new Set(pages(range, count));
  const factor = scale / 100;
  progress?.(`Scaling ${selected.size} of ${counted(count, 'page')}…`);
  const { document, report } = await assemblePdf(everyPage(source).map(entry => {
    if (!selected.has(entry.index)) return entry;
    const { width, height } = pageView(source.getPage(entry.index));
    return { size: [width, height], place: [{ ...entry, scale: factor, x: (width - width * factor) / 2, y: (height - height * factor) / 2 }] };
  }));
  return {
    ...await savePDF(document, safeName(file).replace(/\.pdf$/i, '') + '-scaled', report),
    stats: { Pages: count, Scaled: selected.size, 'Scale (%)': scale },
  };
});
tools['pdf-split-bookmarks'] = tool('Split a PDF into one file per top-level bookmark, packed into a ZIP.', [
  pdf, password,
], async ({ files: chosen, password: key }, { signal }) => {
  await Promise.all([needPdfPages(), needPdfOpen(), needPdfText()]);
  const file = requireFile(chosen);
  const { parts, bookmarks, total, notes } = await bookmarkParts(file, key);
  const source = await pdfSource(await loadPDF(file, key, signal));
  const base = safeName(file).replace(/\.pdf$/i, '');
  const items = [], reports = [], pause = breather(signal);
  for (const [i, entry] of parts.entries()) {
    await pause();
    const { document: part, report } = await subset(source, Array.from({ length: entry.to - entry.from + 1 }, (_, k) => entry.from + k), { part: true });
    reports.push(report);
    if (!entry.front) part.setTitle(entry.title);
    items.push({ name: `${base}-${partName(entry, i, parts[0]).replace(/(?<!-)-+$/, '')}.pdf`, bytes: await part.save() });
  }
  const note = [assemblyNote(reports), ...notes].filter(Boolean).join(' ');
  return {
    ...(note ? { note } : {}),
    files: [await zipOutputs(`${base}-by-bookmarks`, items)],
    stats: { Bookmarks: bookmarks, Parts: items.length, Pages: total },
    table: { headers: ['File', 'Starts page'], rows: parts.map((entry, i) => [items[i].name, entry.from + 1]) },
  };
}, { tags: 'outline pdf-split-outline' });
// Pages whose drawing instructions cannot be read completely.
async function damagedPages(document) {
  const { PDFName, PDFArray, PDFStream } = await lib();
  const found = [];
  for (const [i, { node }] of document.getPages().entries()) {
    try {
      const held = document.context.lookup(node.get(PDFName.of('Contents')));
      for (const item of held instanceof PDFArray ? held.asArray() : held ? [held] : []) {
        const stream = document.context.lookup(item);
        if (!(stream instanceof PDFStream)) throw new Error('missing');
        await streamData(document, stream);
      }
    } catch { found.push(i + 1); }
  }
  return found;
}
tools['pdf-validate'] = tool('Check that a PDF and its pages can be read, and report its version, page count, encryption, and metadata.', [
  pdf, password,
], async ({ files: chosen, password: key }, { signal, progress }) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  const file = requireFile(chosen);
  const bytes = await bytesOf(file);
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 1024)), named = start.match(/%PDF-[\d.]+/)?.[0] || '', isInside = holdsPdf(bytes), header = isInside ? '' : named;
  const result = (verdict, valid, lines, stats = {}) => {
    const text = [verdict, ...lines].join('\n');
    return { text, stats: { Valid: valid, ...stats, ...(header ? { 'PDF version': header.replace('%PDF-', '') } : { Header: start.slice(0, 8).replace(/[^ -~]/g, '') || 'none' }) }, files: [download(safeName(file).replace(/\.pdf$/i, '') + '-validation.txt', text + '\n', 'text/plain')] };
  };
  if (isInside) return result('Invalid PDF', 'No', ['', 'The file is not a PDF, but another kind of file with a PDF in it. Unpack it first.']);
  const encryption = await encryptionOf(bytes), kind = encryption ? ` (${encryption})` : '';
  progress?.('Checking the structure of the file…');
  const closed = error => {
    if (!error.foreign && (!error.password || key)) throw error;
    return result('Encrypted PDF', 'Not checked', [`Header: ${header}`, `Encrypted: yes${kind}. ${accessWords[error.foreign ? 'foreign' : 'password']}`, '', error.foreign ? 'The contents cannot be checked here.' : 'Enter the password to check the contents as well.'], { Encrypted: 'Yes' });
  };
  let check;
  try { check = await withPassword(key, given => runQpdf(file, [...(given ? [`--password=${given}`] : []), '--check', '/input.pdf'], { signal, output: false })); }
  catch (error) { return closed(error); }
  // Only what is wrong with the file counts here. A part of LocalKit that cannot be loaded says nothing about it.
  const unless = value => error => { if (error.unreadable) return value; throw error; };
  const document = await loadPDF(file, key, signal).catch(unless(null));
  // Readers put up with more than pdf-lib does.
  let count = document?.getPageCount() ?? 0;
  if (!document) {
    try { const view = await pdfView(file, key); count = view.numPages; await view.loadingTask.destroy(); }
    catch (error) { if (error.foreign || error.password) return closed(error); unless(0)(error); }
  }
  const problems = qpdfMessages(check.problems);
  if (!count) return result('Invalid PDF', 'No', ['', header ? 'The file starts like a PDF, but no pages could be found in it.' : 'The file does not start like a PDF.', ...problems.map(line => 'QPDF: ' + line)]);
  const pages = document ? await damagedPages(document) : [];
  const facts = document ? documentInfo(document, ['Title', 'Author', 'Creator']) : {};
  // QPDF does not come as far as the password in a file that it cannot open.
  const locked = encryption !== null && (document ? await needsPassword(file, signal) : await pdfView(file, '').then(view => view.loadingTask.destroy(), error => error.password));
  const lines = [
    `Header: ${header || '(none)'}`,
    `Pages: ${count}`,
    `Title: ${facts.Title || '(none)'}`,
    `Author: ${facts.Author || '(none)'}`,
    `Creator: ${facts.Creator || '(none)'}`,
    `Encrypted: ${encryption === null ? 'no' : `yes${kind}, ${locked ? 'opened with the supplied password' : 'opens without a password, but restricts what readers may do'}`}`,
  ];
  const stats = { Pages: count, ...(encryption === null ? {} : { Encrypted: 'Yes' }) };
  if (!problems.length && !pages.length && document) return result('Valid PDF', 'Yes', lines, stats);
  const found = [pages.length && `The contents ${onPages(pages)} cannot be read completely.`, !document && 'The structure of the file has faults that not every program can handle.', ...problems.slice(0, 20).map(line => 'QPDF: ' + line)].filter(Boolean);
  if (check.exit === 2 || pages.length || !document) return result('Damaged PDF. It can be opened, but parts of it are faulty.', 'No, damaged', [...lines, '', ...found], stats);
  return result('Valid PDF with warnings', 'Yes, with warnings', [...lines, '', ...found], stats);
});
tools['pdf-color-adjust'] = tool('Turn pages into pictures and make them grayscale, inverted or black and white.', [
  pdf, password, pageField, choice('mode', 'Adjustment', ['Grayscale', 'Invert', 'Black and white']),
  number('threshold', 'Black-and-white threshold (0–255)', 160, { min: 0, max: 255 }),
], async ({ files: chosen, password: key, pages: range, mode, threshold }, { signal, progress }) => {
  await Promise.all([needPdfPages(), needPdfOpen()]);
  const file = requireFile(chosen);
  const source = await loadPDF(file, key, signal);
  const count = source.getPageCount();
  const selected = new Set(pages(range, count));
  const { document: out, report } = await assemblePdf(everyPage(source).map(entry => (selected.has(entry.index) ? standIn(entry) : entry)));
  let view = await pdfView(file, key), barcodes;
  const reduced = [];
  try {
    view = await withTicks(view, source, selected);
    for (const i of selected) {
      signal?.throwIfAborted();
      progress?.(`Adjusting page ${i + 1} of ${count}…`);
      const { canvas, viewport: { scale } } = await renderPage(view, i, 1.5);
      if (scale < 1.5) reduced.push(i + 1);
      const ctx = canvas.getContext('2d');
      if (mode === 'Black and white') {
        const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const data = image.data;
        for (let p = 0; p < data.length; p += 4) {
          const lum = Math.round(0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]);
          const v = lum > threshold ? 255 : 0;
          data[p] = data[p + 1] = data[p + 2] = v;
        }
        ctx.putImageData(image, 0, 0);
      } else {
        drawFiltered(ctx, canvas, mode === 'Grayscale' ? 'grayscale(1)' : 'invert(1)');
      }
      const blob = await imageBlob(canvas, 'JPEG', 90);
      const image = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
      const page = out.getPage(i);
      page.drawImage(image, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
    }
    barcodes = await undrawnBarcodes(view, selected);
  } finally { await view.loadingTask.destroy(); }
  return {
    ...await savePDF(out, safeName(file).replace(/\.pdf$/i, '') + '-adjusted', report, reducedNote(reduced), barcodeNote(barcodes, 'the new file')),
    stats: { Pages: count, Adjusted: selected.size, Mode: mode },
  };
});

// These make no new PDF, or a protection of their own, or keep the one there is.
const keepsProtection = new Set(['pdf-attachments', 'pdf-unlock', 'pdf-protect', 'pdf-change-password', 'pdf-restrict', 'pdf-compress', 'pdf-linearize']);
function withProtectionNote(id, result, { files, insert, stamp } = {}) {
  if (keepsProtection.has(id) || !(id.startsWith('pdf-split') || result?.files?.some(file => /\.pdf$/i.test(file.name)))) return result;
  const lost = [files, insert, stamp].flatMap(list => [...list || []]).map(protectionOf), what = lost.includes('password') ? 'password' : lost.includes('restrictions') && 'restrictions';
  if (!what) return result;
  const said = `The new ${result.files.length > 1 || id.startsWith('pdf-split') ? 'files have' : 'file has'} no ${what === 'password' ? 'password. Use Protect PDF to add one.' : 'editing restrictions. Use Restrict PDF Permissions to add them.'}`;
  // A tool that calls another one, as Edit PDF does for redacting, gets the sentence with its result.
  return result.note?.endsWith(said) ? result : { ...result, note: [result.note, said].filter(Boolean).join(' ') };
}
// Parts can be missing in a file whose end is missing. Validate PDF says that in its own words.
function withDamageNote(id, result, values) {
  const names = [...new Set(['files', 'other', 'insert', 'stamp'].flatMap(field => [...values?.[field] || []]).filter(isCutOff).map(file => file.name))];
  if (!names.length || id === 'pdf-validate' || !result) return result;
  const said = `The end of ${quoted(names)} is missing. Everything that could be found was used, but pages or parts of them can be missing.`;
  return result.note?.includes(said) ? result : { ...result, note: [said, result.note].filter(Boolean).join(' ') };
}
// pdf-lib and pdf.js answer damaged objects with messages for programmers.
for (const id of Object.keys(tools).filter(id => id.startsWith('pdf-') || id === 'crop-marks')) {
  const { run } = tools[id];
  tools[id].run = async (...args) => {
    await needPdfOpen();
    try { return withDamageNote(id, withProtectionNote(id, await run(...args), args[0]), args[0]); } catch (error) {
      const raw = (error instanceof TypeError && !/fetch|import|module|\bload/i.test(error.message)) || (error instanceof RangeError && /stack/i.test(error.message)) || /^(?:Expected instance of|Attempted to convert)/.test(error?.message);
      throw raw ? new Error('This PDF has damaged parts that this tool cannot handle. Validate PDF can tell more.', { cause: error }) : error;
    }
  };
}
