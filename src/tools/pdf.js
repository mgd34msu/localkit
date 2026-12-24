import { files, text, field, number, choice, toggle, color, tool, download, bytesOf, basename, requireFile, formatNumber, localDate, clamp } from './schema.js';
import { imageOf, canvasOf, imageBlob, imageResult, imageCanvas } from './images.js';
import { drawFiltered } from '../shared/canvas.js';
import { htmlToMarkdown, showHtml } from '../shared/render.js';
import { brandFields, brandFrom } from './business.js';
import { embedPicture } from '../shared/pdf-image.js';
import { assemblePdf, assemblyNote, attachFiles, attachedFiles, clipPage, documentInfo, drawFormValues, drawOnView, embedView, encryptionOf, flattenForm, freeFileName, pageView, pdfSource, removeAttachments, removeMetadata, removeScripts, removeUnused, storedText, streamData } from '../shared/pdf-pages.js';
import { damagedError, foreignError, needsPassword, openFile as loadPDF, passwordError, qpdfMessages, runQpdf, withPassword } from '../shared/pdf-open.js';
import { eraseText } from '../shared/pdf-erase.js';
import { breather, pdfText, splitLines } from '../shared/pdf-text.js';
import { UNSPACED, countWords } from '../shared/words.js';
import { diffTextLines } from '../shared/diff.js';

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
    if (first < 1 || last < 1 || first > count || last > count) throw new Error(`This PDF has ${count} pages.`);
    return Array.from({ length: Math.abs(last - first) + 1 }, (_, i) => first - 1 + i * (last >= first ? 1 : -1));
  });
}
const safeName = file => basename(file.name) || 'document';
const pdfDownload = (name, bytes) => download(name + '.pdf', bytes, 'application/pdf');
// Tools without a password field leave `password` out.
export async function pdfView(file, password) {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return withPassword(password, async key => {
    const request = pdfjs.getDocument({
      data: await bytesOf(file), password: key, isEvalSupported: false, enableXfa: false,
      cMapUrl: '/pdf-assets/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdf-assets/standard_fonts/',
      wasmUrl: '/pdf-assets/wasm/', iccUrl: '/pdf-assets/iccs/',
    });
    try { return await request.promise; }
    catch (error) {
      await request.destroy().catch(() => {});
      if (error.name === 'PasswordException') throw passwordError(file, key, { field: password !== undefined });
      if (error.name === 'InvalidPDFException') throw damagedError(file);
      if (/unknown encryption method|unsupported encryption algorithm/.test(error.message)) throw foreignError(file);
      // pdf.js gives this name to every other error that it meets while it reads a file.
      throw error.name === 'UnknownErrorException' ? Object.assign(error, { unreadable: true }) : error;
    }
  });
}
export async function renderPage(document, index, scale = 1.25) {
  const page = await document.getPage(index + 1);
  const viewport = page.getViewport({ scale });
  const canvas = canvasOf(Math.ceil(viewport.width), Math.ceil(viewport.height));
  await page.render({ canvas, viewport }).promise;
  return { canvas, page, viewport };
}
async function getText(document, index) {
  const page = await document.getPage(index + 1);
  const content = await page.getTextContent();
  // pdf.js lists the spaces between words as items of their own. A bold part of a word is an item too.
  return content.items.map(item => item.str != null ? item.str + (item.hasEOL ? '\n' : '') : '').join('').trim();
}
// Text for comparing: line breaks count as spaces, and as nothing in scripts that do not put spaces between words.
const besideSpace = new RegExp(`(?<=[${UNSPACED}\\p{P}])\\s+(?=[${UNSPACED}])|(?<=[${UNSPACED}])\\s+(?=\\p{P})`, 'gu');
const searchable = value => value.normalize('NFKC').toLowerCase().replace(besideSpace, '').replace(/\s+/g, ' ').trim();
async function documentText(document, indices) {
  const output = [];
  for (const index of indices) output.push(await getText(document, index));
  return output;
}
async function zipOutputs(name, items) {
  const { ZipWriter, BlobWriter, BlobReader } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/zip'));
  for (const file of items) await writer.add(file.name, new BlobReader(file.blob), { useWebWorkers: false });
  return download(name + '.zip', await writer.close());
}
const subset = (document, indices, options) => assemblePdf(indices.map(index => ({ document, index })), options);
const everyPage = document => document.getPageIndices().map(index => ({ document, index }));
// pdf.js shows a ticked box as empty if its drawing has another name than the box asks for, as in forms made by
// LibreOffice. Where a page becomes a picture, the tick would be lost, so it is stored under that name first.
async function withTicks(view, document, indices) {
  const { ticked } = await drawFormValues(document, indices);
  if (!ticked) return view;
  await view.loadingTask.destroy();
  return pdfView(new Blob([await document.save()]));
}
// Opens a PDF of which pages are drawn.
async function pictureView(file, password) {
  const view = await pdfView(file, password);
  const boxes = [...(await view.getFieldObjects())?.values() ?? []].flat();
  if (!boxes.some(box => box.value === 'Off')) return view;
  let document;
  // pdf.js opens some files that pdf-lib does not. They are shown as they are.
  try { document = await loadPDF(file, password); } catch (error) { if (error.unreadable) return view; throw error; }
  return withTicks(view, document, document.getPageIndices());
}
// A new page in place of one that is turned into a picture. Bookmarks, and links unless told otherwise, still lead to it.
function standIn({ document, index }, options) {
  const { width, height } = pageView(document.getPage(index));
  return { size: [width, height], place: [{ document, index, draw: false, ...options }] };
}
async function savePDF(document, name, report, ...notes) {
  // Draw changed form values now. save() would do it after the old ones were cleared away and leave them in the file.
  document.formCache.getValue()?.updateFieldAppearances();
  await removeUnused(document);
  const note = [report && assemblyNote(report), ...notes].filter(Boolean).join(' ');
  return { stats: { Pages: document.getPageCount() }, files: [pdfDownload(name, await document.save())], ...(note ? { note } : {}) };
}
tools['pdf-merge'] = tool('Combine PDFs in the order selected.', [pdfs, password, toggle('reverse', 'Reverse file order')], async ({ files, password, reverse }, { signal }) => {
  requireFile(files, 'PDF');
  const entries = [];
  for (const file of reverse ? [...files].reverse() : files) entries.push(...everyPage(await loadPDF(file, password, signal)));
  const { document, report } = await assemblePdf(entries);
  return savePDF(document, 'merged', report);
}, press);
tools['pdf-interleave'] = tool('Alternate pages from two or more PDFs.', [pdfs, password], async ({ files, password }, { signal }) => {
  if (files.length < 2) throw new Error('Select at least two PDFs.');
  const inputs = [];
  for (const file of files) inputs.push(everyPage(await loadPDF(file, password, signal)));
  const entries = Array.from({ length: Math.max(...inputs.map(item => item.length)) }, (_, i) => inputs.map(group => group[i]).filter(Boolean)).flat();
  const { document, report } = await assemblePdf(entries);
  return savePDF(document, 'interleaved', report);
}, press);
tools['pdf-split'] = tool('Split a PDF by explicit page ranges or a fixed number of pages.', [pdf, password, field('ranges', 'Groups (use semicolons to separate output files)', '', 'text', { placeholder: '1–3; 5,7; 9–11' }), number('each', 'Pages per part (when groups are blank)', 1, { min: 1 })], async ({ files, password, ranges, each }, { signal }) => {
  const file = requireFile(files, 'PDF');
  const document = await loadPDF(file, password, signal);
  const count = document.getPageCount();
  const indexes = document.getPageIndices();
  const groups = ranges.trim() ? ranges.split(';').filter(group => group.trim()).map(value => pages(value, count)) :
    Array.from({ length: Math.ceil(count / each) }, (_, i) => indexes.slice(i * each, (i + 1) * each));
  if (!groups.length) throw new Error('Enter one or more page groups.');
  const results = [], reports = [];
  const source = await pdfSource(document);
  for (const [i, group] of groups.entries()) {
    const part = await subset(source, group, { part: true });
    reports.push(part.report);
    results.push(pdfDownload(`${safeName(file)}-part-${i + 1}`, await part.document.save()));
  }
  const note = assemblyNote(reports);
  return { stats: { Parts: results.length }, files: results.length === 1 ? results : [await zipOutputs('split', results)], ...(note ? { note } : {}) };
}, press);
const subsetOptions = {
  'pdf-extract': ['Save the selected pages as a new PDF.', pageField],
  'pdf-delete-pages': ['Remove pages while retaining the original order.', { ...pageField, label: 'Pages to delete' }],
  'pdf-reorder': ['Provide the output page sequence, including descending ranges.', { ...pageField, label: 'New page sequence', placeholder: '4, 2, 1, 3' }],
  'pdf-reverse': ['Reverse every page in a PDF.'],
  'pdf-duplicate': ['Copy selected pages immediately after their originals.', { ...pageField, label: 'Pages to duplicate' }],
  'pdf-organizer': ['Reorder, extract and duplicate pages with a page sequence.', { ...pageField, label: 'New page sequence', placeholder: '4, 2, 2, 1' }],
  'pdf-extract-odd-even': ['Extract odd or even pages from a PDF.', choice('parity', 'Keep pages', ['Odd', 'Even'])],
};
for (const [id, [description, extra]] of Object.entries(subsetOptions)) tools[id] = tool(description, [pdf, password, ...(extra ? [extra] : [])], async values => {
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
const positions = [numbers('x', 'Left (points)', 36), numbers('y', 'Top (points)', 36)];
const rectangle = [...positions, numbers('width', 'Width (points)', 180, 1), numbers('height', 'Height (points)', 36, 1)];
const note = text('label', 'Text', 'LocalKit');
const inkField = color('ink', 'Text color', '#202328');
const sizeField = numbers('size', 'Font size (points)', 16, 4, 420);
const opacityField = numbers('opacity', 'Opacity (%)', 100, 0, 100);
const optionalImage = files('image/*', false, 'Optional PNG, JPEG or signature image', 'overlay');
const layoutOps = {
  'pdf-rotate': ['Rotate selected PDF pages.', [choice('rotation', 'Rotation', ['90', '180', '270'])]],
  'pdf-watermark': ['Place a centered, rotated watermark on selected pages.', [{ ...note, value: 'DRAFT' }, { ...sizeField, value: 48 }, { ...opacityField, value: 25 }, inkField]],
  'pdf-page-numbers': ['Add page numbers in the footer.', [number('start', 'First number', 1), { ...sizeField, value: 11 }, inkField]],
  'pdf-header-footer': ['Add running headers and footers.', [field('header', 'Header text'), field('footer', 'Footer text'), { ...sizeField, value: 11 }, inkField]],
  'pdf-add-date': ['Stamp a chosen date or the current date on each selected page.', [field('date', 'Date override', '', 'date'), ...positions, sizeField, inkField]],
  'pdf-bates': ['Number documents with a fixed-width Bates stamp.', [field('prefix', 'Prefix', 'DOC-'), number('start', 'First number', 1), number('digits', 'Digits', 6, { min: 1, max: 16 }), { ...sizeField, value: 11 }, inkField]],
  'pdf-crop': ['Set the visible page crop box in PDF points.', rectangle],
  'pdf-remove-metadata': ['Clear common document information and XMP metadata.', []],
  'pdf-flatten': ['Flatten interactive PDF form fields into the page.', []],
  'pdf-annotate': ['Add text, a rectangle, or a highlight to selected pages.', [choice('action', 'Annotation', ['Text', 'Highlight', 'Rectangle']), note, ...rectangle, sizeField, inkField, opacityField]],
  'pdf-sign': ['Place a typed or image signature onto a PDF.', [text('label', 'Typed signature'), optionalImage, ...positions, sizeField, inkField]],
  'pdf-editor': ['Add text, a signature image, a highlight or a form value. “Replace text” takes the old text out of the file, but words inside a picture, as in a scan, are only covered. “Redact” removes both.', [choice('action', 'Edit', ['Text', 'Image', 'Highlight', 'Rectangle', 'Replace text', 'Redact', 'Fill form field', 'Rotate', 'Organize', 'Insert blank page']), note, optionalImage, field('formField', 'Form field name'), ...rectangle, sizeField, inkField, opacityField]],
  'pdf-studio': ['Organize pages, stamp a document, draw annotations, or fill a form field. “Replace text” takes the old text out of the file, but words inside a picture, as in a scan, are only covered. “Redact” removes both.', [choice('action', 'Edit', ['Organize', 'Text', 'Image', 'Highlight', 'Rectangle', 'Replace text', 'Redact', 'Fill form field', 'Rotate', 'Insert blank page']), note, optionalImage, field('formField', 'Form field name'), ...rectangle, sizeField, inkField, opacityField]],
};
function pdfColor(value, rgb) {
  const [r, g, b] = value.match(/[a-f\d]{2}/gi).map(part => parseInt(part, 16) / 255);
  return rgb(r, g, b);
}
const fieldTypes = [['Text', 'PDFTextField'], ['Checkbox', 'PDFCheckBox'], ['Dropdown', 'PDFDropdown'], ['Radio group', 'PDFRadioGroup'], ['List box', 'PDFOptionList'], ['Signature', 'PDFSignature'], ['Button', 'PDFButton']];
const fieldType = (entry, pdfLib) => fieldTypes.find(([, name]) => entry instanceof pdfLib[name])?.[0] || 'Other';
const quoted = (list, most = 20) => list.slice(0, most).map(item => `“${item}”`).join(', ') + (list.length > most ? ' …' : '');
// What the boxes of a checkbox field stand for, as { name, label }. Boxes that are ticked together count once.
function boxValues(entry, { PDFName, PDFArray }) {
  const { dict } = entry.acroField, shown = dict.lookup(PDFName.of('Opt')), found = [];
  for (const [i, widget] of entry.acroField.getWidgets().entries()) {
    const name = widget.getOnValue();
    if (name && !found.some(box => box.name === name)) found.push({ name, label: (shown instanceof PDFArray && storedText(dict.context.lookup(shown.get(i)))) || name.decodeText() });
  }
  return found;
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
  // The form can store another value than the one it shows. pdf-lib draws and stores the shown one.
  if (place !== undefined && stored[place] && stored[place] !== options[place]) {
    entry.updateAppearances(entry.doc.getForm().getDefaultFont());
    entry.acroField.dict.set(pdfLib.PDFName.of('V'), pdfLib.PDFHexString.fromText(stored[place]));
  }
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
  const pdfLib = await lib();
  const { StandardFonts, rgb, degrees, pushGraphicsState, popGraphicsState, concatTransformationMatrix } = pdfLib;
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
    const source = await imageOf(values.overlay[0]);
    try { illustration = await document.embedPng(await (await imageBlob(imageCanvas(source))).arrayBuffer()); }
    finally { source.close?.(); }
  } else if (values.action === 'Image') throw new Error('Choose an image for the overlay.');
  let signature;
  if (id === 'pdf-sign' && !illustration) {
    signature = await document.embedFont(StandardFonts.TimesRomanItalic);
    try { signature.encodeText(splitLines(values.label).join('')); } catch { signature = null; }
  }
  const cut = new Set(), replaced = [], pause = breather(signal);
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
    if (values.action === 'Replace text') replaced.push([index + 1, await eraseText(document, index, values)]);
    await drawOnView(page, ({ width, height }) => {
      const y = height - (values.y || 0);
      const x = values.x || 0;
      // Writes a text whose first line starts at x, y, or with `up` its last one. Lines end 36 points before the edge of the
      // page. Only a word that does not fit before the edge itself is broken.
      const write = (content, x, y, up = false) => {
        if (!content) return;
        const room = Math.max(width - 36 - x, Math.min(face.widestWord(content, size), width - x), 1);
        const rows = face.wrap(content, room, size);
        rows.forEach((row, i) => {
          const at = { size, color: ink, opacity }, place = y + (up ? rows.length - 1 - i : -i) * leading;
          if (id !== 'pdf-sign') { face.draw(page, row, { ...at, x, y: place }); return; }
          // The installed fonts for other alphabets have no slanted letters.
          page.pushOperators(pushGraphicsState(), concatTransformationMatrix(1, 0, .21, 1, x, place));
          face.draw(page, row, { ...at, x: 0, y: 0 });
          page.pushOperators(popGraphicsState());
        });
        if (y - (up ? 0 : rows.length - 1) * leading < 0) cut.add(index + 1);
      };
      if (id === 'pdf-watermark') {
        const { rows, size: fitted } = fitTurned(face, values.label, { width: width - 24, height: height - 24, size });
        const turn = watermarkAngle * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
        rows.forEach((row, i) => {
          const along = -face.width(row, fitted) / 2, up = ((rows.length - 1) / 2 - i) * fitted * 1.2 - fitted * .357;
          face.draw(page, row, { x: width / 2 + along * cos - up * sin, y: height / 2 + along * sin + up * cos, size: fitted, angle: watermarkAngle, color: ink, opacity });
        });
      } else if (id === 'pdf-page-numbers' || id === 'pdf-bates') {
        const stamp = stampOf(order), fitted = face.shrink(stamp, width - 46, size, 1);
        face.draw(page, stamp, { x: Math.max(10, width - 36 - face.width(stamp, fitted)), y: 21, size: fitted, color: ink });
      } else if (id === 'pdf-header-footer') {
        write(values.header, 36, height - 36);
        write(values.footer, 36, 24, true);
      } else if (id === 'pdf-add-date') write(date, x, y - size);
      else if (illustration) {
        const scaled = illustration.scaleToFit(values.width || 180, values.height || 100);
        page.drawImage(illustration, { x, y: y - scaled.height, ...scaled, opacity: faint });
      } else if (['Rectangle', 'Highlight'].includes(values.action)) {
        const highlight = values.action === 'Highlight';
        page.drawRectangle({ x, y: y - values.height, width: values.width, height: values.height, ...(highlight ? { color: rgb(1, .9, .24), opacity: Math.min(.45, opacity) } : { borderColor: ink, borderWidth: 2, borderOpacity: faint }) });
      } else {
        if (values.action === 'Replace text') page.drawRectangle({ x, y: y - values.height, width: values.width, height: values.height, color: rgb(1, 1, 1) });
        if (signature) page.drawText(splitLines(values.label).join('\n'), { font: signature, size, color: ink, x, y: y - size, lineHeight: leading, maxWidth: Math.max(1, width - 36 - x) });
        else write(values.label, x, y - size);
      }
    });
  }
  return { notes: [replaced.length && replacedNote(replaced), cut.size && `Some text runs over the bottom edge ${onPages([...cut])}.`, type.note()] };
}
for (const [id, [description, fields]] of Object.entries(layoutOps)) tools[id] = tool(description, [pdf, password, ...(['pdf-flatten', 'pdf-remove-metadata'].includes(id) ? [] : [pageField]), ...fields], async (values, context) => {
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
    Compress: 'Recompress PDF streams and pack structural objects into smaller object streams. Images can also be stored as JPEG where that is smaller.',
    Unlock: 'Remove encryption using the current document password.',
    Protect: 'Encrypt a PDF with AES-256 using a new password.',
    'Change password': 'Replace an existing PDF password with a new password.',
    'Restrict permissions': 'Encrypt a PDF and set printing and editing permission flags.',
  }[action], [pdf, password, ...(['pdf-protect', 'pdf-change-password', 'pdf-restrict'].includes(id) ? [
    field('newKey', id === 'pdf-restrict' ? 'Open password (optional)' : 'New reader password', '', 'password', { optional: id === 'pdf-restrict' }),
    field('owner', id === 'pdf-restrict' ? 'Owner password' : 'Owner password (optional)', '', 'password', { optional: id !== 'pdf-restrict' }),
  ] : []), ...(id === 'pdf-restrict' ? [toggle('print', 'Allow printing'), toggle('modify', 'Allow editing'), toggle('copy', 'Allow copying')] : []), ...(id === 'pdf-compress' ? [toggle('images', 'Also recompress images as JPEG (some quality loss)', true)] : [])], async (values, { signal, progress }) => {
    const file = requireFile(values.files, 'PDF');
    const args = [...(values.password ? [`--password=${values.password}`] : []), '/input.pdf'];
    if (id === 'pdf-compress') args.push('--recompress-flate', '--compression-level=9', '--object-streams=generate', ...(values.images === false ? [] : ['--optimize-images']));
    else if (id === 'pdf-unlock') args.push('--decrypt');
    else {
      if (id === 'pdf-restrict') {
        if (!values.owner || values.owner === values.newKey) throw new Error('Enter an owner password that differs from the open password.');
      } else if (!values.newKey && !values.owner) throw new Error('Enter a new reader or owner password.');
      args.push('--encrypt', `--user-password=${values.newKey}`, `--owner-password=${values.owner || values.newKey}`, '--bits=256');
      if (id === 'pdf-restrict') args.push(`--print=${values.print ? 'full' : 'none'}`, `--modify=${values.modify ? 'all' : 'none'}`, `--extract=${values.copy ? 'y' : 'n'}`);
      args.push('--');
    }
    progress('Processing PDF streams…');
    const { output } = await runQpdf(file, [...args, '/output.pdf'], { signal, unlock: id !== 'pdf-unlock' });
    return { stats: { Original: formatNumber(file.size) + ' bytes', Result: formatNumber(output.length) + ' bytes' }, files: [pdfDownload(safeName(file) + '-' + id.slice(4), output)] };
  }, press);
}

for (const id of ['pdf-viewer', 'pdf-presentation', 'pdf-screenshot', 'pdf-to-images', 'pdf-to-png', 'pdf-to-jpg', 'pdf-to-webp']) {
  const all = id.startsWith('pdf-to-');
  const slides = id === 'pdf-presentation';
  const format = id === 'pdf-to-jpg' ? 'JPEG' : id === 'pdf-to-webp' ? 'WebP' : 'PNG';
  tools[id] = tool(slides ? 'Present PDF pages full screen and navigate with the keyboard.' : all ? 'Render selected PDF pages as image files.' : 'Render a selected PDF page with zoom and optional text search.', [pdf, password, all ? pageField : pageNumber, numbers('scale', 'Render scale', 1.25, .25, 4), ...(!all && !slides ? [field('query', 'Search text (optional)')] : []), ...(id === 'pdf-to-images' ? [choice('format', 'Output format', ['PNG', 'JPEG', 'WebP'])] : [])], async (values, { progress }) => {
    const file = requireFile(values.files, 'PDF');
    const view = await pictureView(file, values.password);
    try {
      const indices = pages(all ? values.pages : String(values.page), view.numPages);
      const output = [];
      for (const [order, index] of indices.entries()) {
        progress(`Rendering page ${order + 1} of ${indices.length}…`);
        const { canvas } = await renderPage(view, index, values.scale);
        if (slides) return { canvas, stats: { Page: index + 1, Pages: view.numPages }, presentation: { page: index + 1, pages: view.numPages } };
        if (id === 'pdf-viewer') {
          const query = searchable(values.query);
          const matches = [];
          if (query) for (let i = 0; i < view.numPages; i++) if (searchable(await getText(view, i)).includes(query)) matches.push(i + 1);
          return { canvas, stats: { Page: index + 1, Pages: view.numPages, ...(query ? { 'Matching pages': matches.join(', ') || 'None' } : {}) } };
        }
        const rendered = await imageResult(canvas, `${safeName(file)}-page-${index + 1}`, values.format || format);
        output.push(rendered.files[0]);
      }
      return { stats: { Pages: output.length }, files: output.length > 4 ? [await zipOutputs(safeName(file) + '-pages', output)] : output };
    } finally { await view.loadingTask.destroy(); }
  }, press);
}
const pdfTextTools = {
  'pdf-to-text': 'Extract selectable text from a PDF into a text file.',
  'pdf-word-counter': 'Count the words in selectable PDF text.',
  'pdf-to-html': 'Export extracted PDF text as an HTML document.',
};
const escape = value => value.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
for (const [id, description] of Object.entries(pdfTextTools)) tools[id] = tool(description, [pdf, password, pageField], async ({ files, password, pages: range }) => {
  const file = requireFile(files, 'PDF');
  const document = await pdfView(file, password);
  try {
    const indices = pages(range, document.numPages);
    const chunks = await documentText(document, indices);
    const output = chunks.join('\n\n');
    const format = id === 'pdf-to-html' ? 'html' : 'txt';
    const exported = format === 'html' ? '<!doctype html><meta charset="utf-8"><title>PDF text</title>' + chunks.map((value, i) => `<section><h2>Page ${indices[i] + 1}</h2><pre>${escape(value)}</pre></section>`).join('\n') : output;
    return { stats: { Pages: indices.length, Words: countWords(output) }, ...(id === 'pdf-word-counter' ? {} : { text: exported, files: [download(safeName(file) + '.' + format, exported, format === 'html' ? 'text/html' : 'text/plain')] }) };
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
  const file = requireFile(files, 'PDF');
  if (id === 'pdf-page-counter') {
    const rows = [];
    for (const current of files) {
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
    const show = value => {
      if (!value) return '';
      const item = document.context.lookup(value);
      return item?.get?.(key('BaseFont'))?.toString() || item?.toString() || '';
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
        for (const [name, ref] of dictionary?.entries() || []) add(show(ref) || name.toString());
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
  if (await getText(document, index)) return true;
  return (await (await document.getPage(index + 1)).getAnnotations()).some(note => note.subtype === 'Widget');
}
tools['pdf-delete-blank'] = tool('Find pages without text, form fields and visible marks, and remove them. The result lists the removed pages.', [pdf, password, numbers('threshold', 'Maximum marked area (%)', .08, 0, 10)], async ({ files, password, threshold }, { signal, progress }) => {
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
    return { ...made, stats: { ...made.stats, 'Removed pages': blank.join(', ') || 'None' } };
  } finally { await view.loadingTask.destroy(); }
}, press);
async function comparisonPage(document, index) {
  if (index >= document.numPages) return null;
  const page = await document.getPage(index + 1);
  const viewport = page.getViewport({ scale: 1 });
  const scale = Math.min(1, 900 / Math.max(viewport.width, viewport.height));
  return (await renderPage(document, index, scale)).canvas;
}

function onWhite(image, width, height) {
  const canvas = canvasOf(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  if (image) ctx.drawImage(image, 0, 0);
  return ctx;
}

function difference(left, right, width, height, preview) {
  const a = left.getImageData(0, 0, width, height).data;
  const b = right.getImageData(0, 0, width, height).data;
  let changed = 0;
  const pixels = preview?.createImageData(width, height);
  for (let i = 0; i < a.length; i += 4) {
    const delta = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
    if (delta > 16) changed++;
    if (!pixels) continue;
    if (delta > 16) {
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
  return 100 * changed / (width * height);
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
      const one = (await documentText(first, pages('', first.numPages))).join('\n\n');
      const two = (await documentText(second, pages('', second.numPages))).join('\n\n');
      return { stats, diff: await diffTextLines(one, two) };
    }
    const count = Math.max(first.numPages, second.numPages);
    const [selected] = pages(String(page), count);
    const rows = [];
    let canvas;
    for (let index = 0; index < count; index++) {
      signal.throwIfAborted();
      progress(`Comparing page ${index + 1} of ${count}…`);
      const [original, comparison] = await Promise.all([comparisonPage(first, index), comparisonPage(second, index)]);
      const width = Math.max(original?.width ?? 0, comparison?.width ?? 0);
      const height = Math.max(original?.height ?? 0, comparison?.height ?? 0);
      const left = onWhite(original, width, height);
      const right = onWhite(comparison, width, height);
      let ctx;
      if (index === selected) {
        canvas = canvasOf(mode === 'Side by side' ? width * 2 + 8 : width, height);
        ctx = canvas.getContext('2d');
      }
      const percent = difference(left, right, width, height, mode === 'Difference' ? ctx : undefined);
      rows.push([index + 1, original && comparison ? percent.toFixed(2) + '%' : 'Missing page']);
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
        const timer = setInterval(draw, 550);
        signal.addEventListener('abort', () => clearInterval(timer), { once: true });
      }
    }
    return { canvas, stats, table: { headers: ['Page', 'Changed pixels'], rows } };
  } finally { await first.loadingTask.destroy(); await second?.loadingTask.destroy(); }
}, press);
tools['pdf-redact'] = tool('Permanently redact a rectangular region by rasterizing selected pages.', [pdf, password, pageField, ...rectangle, color('ink', 'Redaction color', '#000000')], async ({ files, password, pages: range, x, y, width, height, ink }, { progress }) => {
  const file = requireFile(files, 'PDF');
  let view = await pdfView(file, password);
  try {
    const { PDFName } = await lib();
    const origin = await loadPDF(file, password);
    const selected = new Set(pages(range, view.numPages));
    view = await withTicks(view, origin, selected);
    const safePages = view.numPages - selected.size;
    const { document: output, report } = await assemblePdf(everyPage(origin).map(entry => (selected.has(entry.index) ? standIn(entry, { links: false }) : entry)), { part: true, info: ['Title'], names: false });
    for (const i of selected) {
      progress(`Redacting page ${i + 1} of ${view.numPages}…`);
      const scale = 2;
      const { canvas } = await renderPage(view, i, scale);
      if (x + width > canvas.width / scale || y + height > canvas.height / scale) throw new Error(`The rectangle falls outside page ${i + 1}.`);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = ink;
      ctx.fillRect(x * scale, y * scale, width * scale, height * scale);
      const data = await imageBlob(canvas, 'PNG');
      const image = await output.embedPng(await data.arrayBuffer());
      const page = output.getPage(i);
      page.drawImage(image, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
    }
    const kept = [output.getTitle() && 'title', output.catalog.has(PDFName.of('Outlines')) && 'bookmarks'].filter(Boolean);
    return {
      ...await savePDF(output, safeName(file) + '-redacted'),
      note: [`Rasterized ${counted(selected.size, 'page')}. ${counted(safePages, 'page was', 'pages were')} copied without redaction.`, kept.length && `The ${kept.join(' and ')} of the file ${kept.join() === 'title' ? 'stays' : 'stay'} readable.`, assemblyNote(report)].filter(Boolean).join(' '),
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
  const { OPS, ImageKind } = await import('pdfjs-dist');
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
for (const id of ['pdf-n-up', 'pdf-booklet', 'pdf-resize', 'pdf-margins']) {
  tools[id] = tool('Lay out PDF pages on new paper with the chosen scale and margins.', [pdf, password, paper, margin, ...(id === 'pdf-n-up' ? [number('columns', 'Columns', 2, { min: 1, max: 8 }), number('rows', 'Rows', 2, { min: 1, max: 8 })] : [])], async ({ files, password, paper, margin, columns = 1, rows = 1 }) => {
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
tools['images-to-pdf'] = tool('Combine images as pages in a single PDF.', [files('image/*,.heic,.heif,.svg', true, 'Choose images'), paper, margin, field('title', 'Title page text (optional)'), field('footer', 'Footer text (optional)')], async ({ files, paper, margin, title, footer }) => {
  requireFile(files, 'source image');
  const { PDFDocument, StandardFonts, rgb } = await lib();
  const output = await PDFDocument.create();
  const font = await output.embedFont(StandardFonts.Helvetica);
  const bold = await output.embedFont(StandardFonts.HelveticaBold);
  const drawFooter = page => {
    if (!footer?.trim()) return;
    const text = footer.trim();
    const width = font.widthOfTextAtSize(text, 9);
    page.drawText(text, { x: (page.getWidth() - width) / 2, y: 14, size: 9, font, color: rgb(0.35, 0.35, 0.35) });
  };
  if (title?.trim()) {
    const page = output.addPage(pageSizes[paper]);
    const text = title.trim();
    const width = bold.widthOfTextAtSize(text, 28);
    page.drawText(text, { x: (page.getWidth() - width) / 2, y: page.getHeight() / 2, size: 28, font: bold, color: rgb(0.1, 0.1, 0.1) });
    drawFooter(page);
  }
  for (const file of files) {
    const source = await imageOf(file).catch(error => { throw new Error(`${file.name}: ${error.message}`); });
    try {
      const image = await output.embedPng(await (await imageBlob(imageCanvas(source))).arrayBuffer());
      const page = output.addPage(pageSizes[paper]);
      const size = image.scaleToFit(page.getWidth() - margin * 2, page.getHeight() - margin * 2);
      page.drawImage(image, { x: (page.getWidth() - size.width) / 2, y: (page.getHeight() - size.height) / 2, ...size });
      drawFooter(page);
    } finally { source.close?.(); }
  }
  return savePDF(output, 'images');
}, press);

for (const id of ['pdf-editor', 'pdf-studio', 'pdf-annotate', 'pdf-sign', 'pdf-redact', 'pdf-crop']) {
  tools[id].preview = async values => {
    const file = requireFile(values.files, 'PDF');
    const document = await pictureView(file, values.password);
    try {
      const index = pages(values.pages || '', document.numPages)[0];
      const { canvas, viewport } = await renderPage(document, index, 1.1);
      const planned = values.action === 'Replace text' && await loadPDF(file, values.password).then(async origin => replacedNote([[index + 1, await eraseText(origin, index, values, { try: true })]], true));
      if (values.width && values.height) {
        const ctx = canvas.getContext('2d');
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = '#db3f55';
        ctx.lineWidth = 2;
        ctx.strokeRect(values.x * viewport.scale, values.y * viewport.scale, values.width * viewport.scale, values.height * viewport.scale);
      }
      return {
        canvas,
        note: `Page ${index + 1} preview. Click the page to set a new position, then run the tool to export.${planned ? ' ' + planned : ''}`,
        placement: { scale: viewport.scale },
      };
    } finally { await document.loadingTask.destroy(); }
  };
}

tools['pdf-form-inspector'] = tool('List every AcroForm field in a PDF: name, type, current value, and options.', [pdf, password], async ({ files, password: key }, { signal }) => {
  const file = requireFile(files, 'PDF');
  const pdfLib = await lib();
  const doc = await loadPDF(file, key, signal);
  const form = doc.getForm();
  const rows = form.getFields().map(entry => {
    const type = fieldType(entry, pdfLib);
    let value = '', options = '';
    if (type === 'Text') value = storedText(entry.acroField.getValue());
    else if (type === 'Checkbox') {
      const boxes = boxValues(entry, pdfLib), ticked = boxes.find(box => box.name === entry.acroField.getValue());
      value = !ticked ? 'Unchecked' : boxes.length > 1 ? ticked.label : 'Checked';
      if (boxes.length > 1) options = boxes.map(box => box.label).join(', ');
    }
    else if (type === 'Radio group') value = entry.getSelected() || '';
    else if (type === 'Dropdown' || type === 'List box') value = entry.acroField.getValues().map(storedText).join(', ');
    if (['Dropdown', 'Radio group', 'List box'].includes(type)) options = entry.getOptions().join(', ');
    return { name: entry.getName(), type, value, options };
  });
  const json = JSON.stringify(rows, null, 2);
  return { stats: { Fields: rows.length }, table: { headers: ['Field', 'Type', 'Value', 'Options'], rows: rows.map(row => [row.name, row.type, row.value, row.options]) }, text: json, files: [download('form-fields.json', json, 'application/json')] };
});
tools['pdf-form-filler'] = tool('Fill the form fields of a PDF from "name=value" lines. Use yes or no for checkboxes, and one of the options for lists and for fields with several boxes.', [pdf, password, text('valuesToFill', 'Field values, one name=value per line', 'name=LocalKit User\ncity=Chicago')], async ({ files, password: key, valuesToFill }, { signal }) => {
  const file = requireFile(files, 'PDF');
  const doc = await loadPDF(file, key, signal);
  const pdfLib = await lib();
  const fields = doc.getForm().getFields();
  if (!fields.length) return { stats: { Fields: 0 }, text: 'This PDF has no AcroForm fields to fill.' };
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
tools['pdf-split-outline'] = tool('Split a PDF into one file per top-level bookmark.', [pdf, password], async ({ files, password: key }, { signal }) => {
  const file = requireFile(files, 'PDF');
  const { parts, notes } = await bookmarkParts(file, key);
  const source = await pdfSource(await loadPDF(file, key, signal));
  const outputs = [], reports = [];
  for (const [index, entry] of parts.entries()) {
    const { document: part, report } = await subset(source, Array.from({ length: entry.to - entry.from + 1 }, (_, i) => entry.from + i), { part: true });
    reports.push(report);
    outputs.push({ name: partName(entry, index, parts[0]) + '.pdf', blob: new Blob([await part.save()], { type: 'application/pdf' }) });
  }
  const note = [assemblyNote(reports), ...notes].filter(Boolean).join(' ');
  return { ...(note ? { note } : {}), stats: { Sections: outputs.length }, table: { headers: ['Section', 'Starts page'], rows: parts.map((entry, i) => [outputs[i].name, entry.from + 1]) }, files: [await zipOutputs('split-by-outline', outputs)] };
});
tools['pdf-insert-pages'] = tool('Insert pages from a second PDF at a chosen position.', [pdf, { ...pdf, id: 'insert', label: 'Choose PDF to insert' }, password, number('position', 'Insert before page (1 = start)', 1, { min: 1 })], async ({ files, insert, password: key, position }, { signal }) => {
  const base = await loadPDF(requireFile(files, 'PDF'), key, signal);
  const extra = await loadPDF(requireFile(insert, 'PDF to insert'), key, signal);
  const at = Math.min(base.getPageCount(), Math.max(0, Number(position) - 1));
  const own = everyPage(base);
  const { document, report } = await assemblePdf([...own.slice(0, at), ...everyPage(extra), ...own.slice(at)], { main: base });
  return savePDF(document, basename(files[0].name) + '-inserted', report);
});
tools['pdf-stamp-overlay'] = tool('Stamp the first page of one PDF onto every page of another. On pages of another shape the stamp keeps its proportions and is centered.', [pdf, { ...pdf, id: 'stamp', label: 'Choose stamp PDF (first page)' }, password], async ({ files, stamp, password: key }, { signal }) => {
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
tools['pdf-text-diff'] = tool('Diff the extracted text of two PDFs word by word.', [pdf, { ...pdf, id: 'other', label: 'Choose second PDF' }, password], async ({ files, other, password: key }, { signal }) => {
  const [leftFile, rightFile] = [requireFile(files, 'first PDF'), requireFile(other, 'second PDF')];
  void signal;
  const extract = async file => {
    const view = await pdfView(file, key);
    try { return (await documentText(view, Array.from({ length: view.numPages }, (_, i) => i))).join('\n\n'); }
    finally { await view.loadingTask.destroy().catch(() => {}); }
  };
  const [left, right] = await Promise.all([extract(leftFile), extract(rightFile)]);
  const { diffWords } = await import('diff');
  const parts = diffWords(left, right);
  return { diff: parts, stats: { 'First words': countWords(left), 'Second words': countWords(right) }, files: [download('first.txt', left, 'text/plain'), download('second.txt', right, 'text/plain')] };
});
tools['pdf-security-sanitizer'] = tool('Remove JavaScript, launch actions, and auto-open actions from a PDF.', [pdf, password, toggle('removeAttachments', 'Also remove attached files', true)], async ({ files, password: key, removeAttachments: dropFiles = true }, { signal }) => {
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
      plan.scale < Number(scale) && `The thumbnails were drawn at scale ${plan.scale.toFixed(2)}, because larger ones would not fit into one image. Fewer columns leave more room.`,
    ].filter(Boolean).join(' ');
    return {
      ...(sheets > 1 ? { canvas: first } : {}), stats: { ...results[0].stats, ...(sheets > 1 ? { Sheets: sheets } : {}), Pages: sizes.length },
      files: results.flatMap(result => result.files), ...(notes ? { note: notes } : {}),
    };
  } finally { await view.loadingTask.destroy().catch(() => {}); }
});
tools['crop-marks'] = tool('Add printer crop marks around each page. The sheet grows to make room for them, and the page keeps its size.', [pdf, password, number('length', 'Mark length (mm)', 8, { min: 2, max: 40, step: 'any' }), number('offset', 'Offset from trim (mm)', 3, { min: 0, max: 20, step: 'any' })], async ({ files, password: key, length, offset }, { signal }) => {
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

async function renderPlainTextPdf(text, title, brand = null) {
  const { PDFDocument, StandardFonts, degrees, rgb } = await lib();
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const safe = line => [...line].map(char => char.codePointAt(0) <= 255 ? char : '?').join('');
  const accentRgb = brand?.accent && /^#[0-9a-f]{6}$/i.test(brand.accent) ? rgb(parseInt(brand.accent.slice(1, 3), 16) / 255, parseInt(brand.accent.slice(3, 5), 16) / 255, parseInt(brand.accent.slice(5, 7), 16) / 255) : null;
  const [logoImage, watermarkImage] = await Promise.all([brand?.logo, brand?.watermark].map(image => image ? embedPicture(doc, image) : null));
  const watermarkOpacity = Math.min(1, Math.max(0, brand?.watermarkOpacity ?? .08));
  const drawWatermark = target => {
    if (!watermarkOpacity) return;
    if (watermarkImage) {
      const scaled = watermarkImage.scaleToFit(595 * .72, 842 * .72);
      target.drawImage(watermarkImage, { x: (595 - scaled.width) / 2, y: (842 - scaled.height) / 2, ...scaled, opacity: watermarkOpacity });
    } else if (brand?.watermarkText) {
      const size = 48;
      const textWidth = bold.widthOfTextAtSize(brand.watermarkText, size);
      target.drawText(brand.watermarkText, { x: (595 - textWidth) / 2, y: 421, size, font: bold, color: rgb(.5, .53, .5), opacity: watermarkOpacity, rotate: degrees(35) });
    }
  };
  let page = doc.addPage([595, 842]);
  let y = 790;
  drawWatermark(page);
  if (accentRgb) page.drawRectangle({ x: 0, y: 836, width: 595, height: 6, color: accentRgb });
  if (brand?.headingText) {
    page.drawText(safe(brand.headingText), { x: 48, y: 792, size: 20, font: bold, color: accentRgb || rgb(.1, .1, .1) });
    y = 764;
  }
  if (brand?.headerText) {
    page.drawText(safe(brand.headerText), { x: 48, y, size: 11, font, color: rgb(.35, .4, .35) });
    y -= 18;
  }
  if (logoImage) {
    const scaled = logoImage.scaleToFit(180, 54);
    page.drawImage(logoImage, { x: 595 - 48 - scaled.width, y: 842 - 48 - scaled.height + 18, ...scaled });
  }
  const newPage = () => { page = doc.addPage([595, 842]); drawWatermark(page); y = 790; };
  for (const line of text.split(/\r?\n/)) {
    const chunks = [];
    let current = '';
    for (const word of safe(line).split(/\s+/).filter(Boolean)) {
      if ((current + ' ' + word).trim().length > 92) { chunks.push(current.trim()); current = word; }
      else current += ' ' + word;
    }
    if (current.trim() || !line.trim()) chunks.push(current.trim());
    for (const chunk of chunks) {
      if (y < 56) newPage();
      if (chunk) page.drawText(chunk, { x: 48, y, size: 11, font, color: rgb(0, 0, 0) });
      y -= 15;
    }
  }
  doc.getPages().forEach((target, index) => {
    if (brand?.footerText) target.drawText(safe(brand.footerText), { x: 48, y: 32, size: 9, font, color: rgb(.4, .4, .4) });
    target.drawText(String(index + 1), { x: 595 - 48, y: 32, size: 9, font, color: rgb(.4, .4, .4) });
  });
  return doc.save();
}
tools['odt-studio'] = tool('Read an OpenDocument (.odt) file as text or PDF.', [files('.odt', false, 'Choose an .odt file'), choice('mode', 'Mode', ['Text and preview', 'PDF']), field('docTitle', 'PDF title (blank for file name)'), ...brandFields], async ({ files, mode, docTitle, headerText, logoImage, watermarkImage, watermarkText, watermarkOpacity, footerText, accent }) => {
  const file = requireFile(files, 'ODT file');
  const { ZipReader, BlobReader, TextWriter } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new BlobReader(file));
  let contentXml;
  try {
    const entry = (await reader.getEntries()).find(item => item.filename === 'content.xml');
    if (!entry) throw new Error('This ODT package has no content.xml.');
    contentXml = await entry.getData(new TextWriter());
  } finally { await reader.close(); }
  const doc = new DOMParser().parseFromString(contentXml, 'text/xml');
  if (doc.querySelector('parsererror')) throw new Error('The ODT content.xml could not be parsed.');
  const blocks = [];
  const textOf = node => [...node.childNodes].map(child => child.nodeType === 3 ? child.textContent : child.localName === 'tab' ? '\t' : child.localName === 'line-break' ? '\n' : textOf(child)).join('');
  const textNs = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
  for (const node of doc.getElementsByTagName('*')) {
    if (!['h', 'p'].includes(node.localName) || node.namespaceURI !== textNs) continue;
    let ancestor = node.parentElement;
    let nested = false;
    while (ancestor) {
      if (['h', 'p'].includes(ancestor.localName) && ancestor.namespaceURI === textNs) { nested = true; break; }
      ancestor = ancestor.parentElement;
    }
    if (nested) continue;
    const value = textOf(node).trim();
    if (value) blocks.push(value);
  }
  const text = blocks.join('\n\n') + '\n';
  if (!text.trim()) throw new Error('No readable text was found in this ODT file.');
  if (mode === 'PDF') {
    const brand = await brandFrom({ logoImage, watermarkImage, watermarkText, watermarkOpacity, footerText, accent });
    brand.headingText = (docTitle || '').trim() || basename(file.name);
    brand.headerText = (headerText || '').trim();
    const bytes = await renderPlainTextPdf(text, basename(file.name), brand);
    return { stats: { Paragraphs: blocks.length, Words: text.split(/\s+/).filter(Boolean).length }, files: [download(basename(file.name) + '.pdf', bytes, 'application/pdf')] };
  }
  const html = blocks.map(block => '<p>' + block.replaceAll('&', '&amp;').replaceAll('<', '&lt;') + '</p>').join('\n');
  return { html, text, stats: { Paragraphs: blocks.length, Words: text.split(/\s+/).filter(Boolean).length }, files: [download(basename(file.name) + '.txt', text, 'text/plain')] };
});
function rtfToText(source) {
  const skipDestinations = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer', 'headerl', 'headerr', 'footerl', 'footerr', 'footnote', 'annotation', 'xe', 'tc', 'datastore', 'generator', 'themelang', 'xmlnstbl', 'listtable', 'listoverridetable', 'rsidtbl', 'mmathPr']);
  let output = '';
  let index = 0;
  const stack = [];
  let skipping = 0;
  let raisedAt = -1;
  while (index < source.length) {
    const char = source[index];
    if (char === '\\') {
      const next = source[index + 1];
      if (next === "'") {
        const hex = source.slice(index + 2, index + 4);
        if (!skipping && /^[0-9a-f]{2}$/i.test(hex)) output += new TextDecoder('windows-1252').decode(new Uint8Array([parseInt(hex, 16)]));
        index += 4;
        continue;
      }
      if (next === 'u' && /-?\d/.test(source[index + 2] || '')) {
        const match = source.slice(index + 2).match(/^-?\d+/);
        const code = Number(match[0]);
        if (!skipping) output += String.fromCodePoint(code < 0 ? code + 65536 : code);
        index += 2 + match[0].length;
        if (source[index] === '?' || source[index] === '~') index++;
        continue;
      }
      if (next && '\\{}~*'.includes(next)) {
        if (!skipping) output += next === '~' ? '\u00a0' : next;
        index += 2;
        continue;
      }
      const word = source.slice(index + 1).match(/^[a-zA-Z]+-?\d*\s?/);
      if (word) {
        const command = word[0].trim();
        const suppressSpace = /[a-zA-Z]-?\d+$/.test(command);
        void suppressSpace;
        if (skipDestinations.has(command.replace(/-?\d+$/, ''))) { skipping++; raisedAt = stack.length - 1; }
        else if (!skipping) {
          if (command.startsWith('par')) output += '\n\n';
          else if (command.startsWith('line')) output += '\n';
          else if (command.startsWith('tab')) output += '\t';
          else if (command === 'bullet') output += '• ';
        }
        index += 1 + word[0].length;
        continue;
      }
      index += 2;
      continue;
    }
    if (char === '{') { stack.push(skipping); index++; continue; }
    if (char === '}') { const depth = stack.length - 1; stack.pop(); if (raisedAt >= 0 && depth === raisedAt) { skipping = Math.max(0, skipping - 1); raisedAt = -1; } index++; continue; }
    if (char === '\r' || char === '\n') { index++; continue; }
    if (!skipping) output += char;
    index++;
  }
  return output.replace(/[ \t]+(\n)/g, '$1').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
tools['rtf-converter'] = tool('Convert an RTF file to text or PDF.', [files('.rtf', false, 'Choose an RTF file'), choice('mode', 'Mode', ['Text', 'PDF']), field('docTitle', 'PDF title (blank for file name)'), ...brandFields], async ({ files, mode, docTitle, headerText, logoImage, watermarkImage, watermarkText, watermarkOpacity, footerText, accent }) => {
  const file = requireFile(files, 'RTF file');
  const source = await file.text();
  if (!source.startsWith('{\\rtf')) throw new Error('This file does not start with {\\rtf. It may not be an RTF file.');
  const text = rtfToText(source);
  if (mode === 'PDF') {
    const brand = await brandFrom({ logoImage, watermarkImage, watermarkText, watermarkOpacity, footerText, accent });
    brand.headingText = (docTitle || '').trim() || basename(file.name);
    brand.headerText = (headerText || '').trim();
    const bytes = await renderPlainTextPdf(text, basename(file.name), brand);
    return { stats: { Words: text.split(/\s+/).filter(Boolean).length }, files: [download(basename(file.name) + '.pdf', bytes, 'application/pdf')] };
  }
  return { text, stats: { Words: text.split(/\s+/).filter(Boolean).length }, files: [download(basename(file.name) + '.txt', text, 'text/plain')] };
});
tools['epub-builder'] = tool('Build a valid EPUB 3 book from Markdown chapters and an optional cover image.', [text('title', 'Book title', 'My Book'), text('author', 'Author', 'LocalKit'), text('chapters', 'Chapters (Markdown, each # heading starts a chapter)', '# Chapter One\n\nHello from LocalKit.\n\n# Chapter Two\n\nA second chapter.'), files('.jpg,.jpeg,.png', false, 'Cover image (optional)', 'cover')], async ({ title, author, chapters, cover }) => {
  const parts = chapters.split(/^# /m).map(part => part.trim()).filter(Boolean);
  if (!parts.length) throw new Error('Add at least one chapter starting with "# ".');
  const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = s => escape(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*]+)\*/g, '<em>$1</em>');
  const render = body => body.split(/\n{2,}/).map(chunk => {
    const lines = chunk.split('\n').map(line => line.trim()).filter(Boolean);
    if (!lines.length) return '';
    if (lines.every(line => line.startsWith('- '))) return '<ul>' + lines.map(line => `<li>${inline(line.slice(2))}</li>`).join('') + '</ul>';
    if (lines.length === 1 && lines[0].startsWith('## ')) return `<h2>${inline(lines[0].slice(3))}</h2>`;
    return '<p>' + lines.map(inline).join(' ') + '</p>';
  }).filter(Boolean).join('\n');
  const book = parts.map(part => {
    const nl = part.indexOf('\n');
    return { head: (nl < 0 ? part : part.slice(0, nl)).trim(), body: nl < 0 ? '' : part.slice(nl + 1).trim() };
  });
  const bookTitle = title.trim() || 'Untitled';
  const slug = bookTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'book';
  const coverFile = Array.isArray(cover) ? cover[0] : cover || null;
  const coverIsPng = coverFile?.type === 'image/png' || /\.png$/i.test(coverFile?.name || '');
  const coverName = coverIsPng ? 'cover.png' : 'cover.jpg';
  const xhtml = (head, body) => `<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${escape(head)}</title></head><body><h1>${escape(head)}</h1>\n${body}\n</body></html>`;
  const chapterFiles = book.map((chapter, i) => ({ href: `chap${i + 1}.xhtml`, content: xhtml(chapter.head, render(chapter.body)) }));
  const nav = `<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><h1>Contents</h1><ol>${book.map((chapter, i) => `<li><a href="chap${i + 1}.xhtml">${escape(chapter.head)}</a></li>`).join('')}</ol></nav></body></html>`;
  const manifest = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    ...chapterFiles.map((chapter, i) => `<item id="chap${i + 1}" href="${chapter.href}" media-type="application/xhtml+xml"/>`),
    ...(coverFile ? [`<item id="cover" href="${coverName}" media-type="${coverIsPng ? 'image/png' : 'image/jpeg'}" properties="cover-image"/>`] : []),
  ].join('\n');
  const spine = chapterFiles.map((_, i) => `<itemref idref="chap${i + 1}"/>`).join('\n');
  const opf = `<?xml version="1.0" encoding="UTF-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">\n<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n<dc:identifier id="bookid">urn:localkit:${slug}</dc:identifier>\n<dc:title>${escape(bookTitle)}</dc:title>\n<dc:creator>${escape(author.trim() || 'Unknown')}</dc:creator>\n<dc:language>en</dc:language>\n<meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta>\n</metadata>\n<manifest>\n${manifest}\n</manifest>\n<spine>\n${spine}\n</spine>\n</package>`;
  const { ZipWriter, BlobWriter, BlobReader } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/epub+zip'));
  await writer.add('mimetype', new BlobReader(new Blob(['application/epub+zip'], { type: 'text/plain' })), { useWebWorkers: false, compressionMethod: 0 });
  const addText = async (name, content) => writer.add(name, new BlobReader(new Blob([content], { type: 'application/xhtml+xml' })), { useWebWorkers: false });
  await addText('META-INF/container.xml', '<?xml version="1.0"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  await addText('OEBPS/content.opf', opf);
  await addText('OEBPS/nav.xhtml', nav);
  for (const chapter of chapterFiles) await addText(`OEBPS/${chapter.href}`, chapter.content);
  if (coverFile) await writer.add(`OEBPS/${coverName}`, new BlobReader(coverFile), { useWebWorkers: false });
  const blob = await writer.close();
  return { stats: { Chapters: book.length, Title: bookTitle }, files: [download(`${slug}.epub`, blob, 'application/epub+zip')] };
});
// Chapters are XHTML, where <title/> is a complete element. Damaged ones are read as HTML.
function chapterBody(raw) {
  const page = new DOMParser().parseFromString('', 'text/html');
  const strict = new DOMParser().parseFromString(raw, 'application/xhtml+xml');
  const body = strict.getElementsByTagName('parsererror').length ? null : strict.getElementsByTagNameNS('*', 'body')[0];
  if (!body) return new DOMParser().parseFromString(raw.replace(/<(title|script|style|textarea|iframe|noscript|a|div|span|p)\b([^>]*)\/>/gi, '<$1$2></$1>'), 'text/html').body;
  page.body.append(...[...body.childNodes].map(node => page.importNode(node, true)));
  if (body.id) { const anchor = page.createElement('a'); anchor.id = body.id; page.body.prepend(anchor); }
  return page.body;
}
tools['epub-reader'] = tool('Read an EPUB book in a preview, or export its full text.', [files('.epub', false, 'Choose an EPUB file'), choice('mode', 'Mode', ['Read preview', 'Export text'])], async ({ files, mode }, { progress }) => {
  const file = requireFile(files, 'EPUB file');
  const { ZipReader, BlobReader, TextWriter, Data64URIWriter } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new BlobReader(file));
  try {
    const entries = await reader.getEntries();
    const byName = new Map(entries.map(entry => [entry.filename, entry]));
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
    const items = [...opfDoc.querySelectorAll('manifest item')].map(item => ({ id: item.getAttribute('id'), type: item.getAttribute('media-type') || '', path: inBook(rootfile, item.getAttribute('href') || '').path }));
    const manifest = new Map(items.map(item => [item.id, item.path])), typeOf = new Map(items.map(item => [item.path, item.type]));
    const spineRefs = [...opfDoc.querySelectorAll('spine itemref')].map(item => item.getAttribute('idref')).filter(Boolean);
    const chapterOf = new Map(spineRefs.map((ref, i) => [manifest.get(ref), i + 1]));
    const pictures = new Map();
    const entryAt = path => path && (byName.get(path) || byName.get(encodeURI(path)));
    const picture = path => {
      if (!pictures.has(path)) {
        const entry = entryAt(path), type = (typeOf.get(path) || attachMime(path || '')).toLowerCase();
        pictures.set(path, entry && type.startsWith('image/') ? entry.getData(new Data64URIWriter(type)).catch(() => '') : '');
      }
      return pictures.get(path);
    };
    const chaptersHtml = [], chaptersText = [];
    for (const [i, ref] of spineRefs.entries()) {
      const path = manifest.get(ref), entry = entryAt(path);
      if (!entry) continue;
      progress?.(`Reading chapter ${i + 1} of ${spineRefs.length}…`);
      const raw = await entry.getData(new TextWriter()).catch(() => '');
      if (!raw.trim()) continue;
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
    if (mode === 'Export text') {
      const text = chaptersText.join('\n\n') + '\n';
      return { stats: { Chapters: spineRefs.length, Words: text.split(/\s+/).filter(Boolean).length }, text, files: [download(basename(file.name) + '.txt', text, 'text/plain')] };
    }
    return { html: chaptersHtml.join('\n'), stats: { Chapters: spineRefs.length } };
  } finally { await reader.close(); }
});
const attachMime = name => {
  const ext = name.split('.').pop()?.toLowerCase(), office = 'application/vnd.openxmlformats-officedocument.', open = 'application/vnd.oasis.opendocument.';
  return {
    txt: 'text/plain', md: 'text/markdown', html: 'text/html', json: 'application/json', xml: 'application/xml', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', csv: 'text/csv', zip: 'application/zip',
    docx: office + 'wordprocessingml.document', xlsx: office + 'spreadsheetml.sheet', pptx: office + 'presentationml.presentation', odt: open + 'text', ods: open + 'spreadsheet', odp: open + 'presentation', rtf: 'application/rtf', doc: 'application/msword', xls: 'application/vnd.ms-excel',
    yaml: 'application/yaml', yml: 'application/yaml', ics: 'text/calendar', eml: 'message/rfc822', mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', tif: 'image/tiff', tiff: 'image/tiff',
  }[ext] || 'application/octet-stream';
};
tools['pdf-attach-files'] = tool('Embed files into a PDF as attachments (like Stirling PDF “Attach files”), readable by any PDF viewer.', [
  pdf, password, files('*/*', true, 'Files to attach', 'attachments'),
], async ({ files: chosen, attachments, password: key }, { signal }) => {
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
tools['pdf-scale-pages'] = tool('Scale page content up or down inside the original page size (Adjust PDF scale, like Stirling PDF).', [
  pdf, password, pageField, number('scale', 'Scale (%)', 50, { min: 1, max: 500 }),
], async ({ files: chosen, password: key, pages: range, scale }, { signal, progress }) => {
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
  const file = requireFile(chosen);
  const { parts, bookmarks, total, notes } = await bookmarkParts(file, key);
  const source = await pdfSource(await loadPDF(file, key, signal));
  const base = safeName(file).replace(/\.pdf$/i, '');
  const items = [], reports = [];
  for (const [i, entry] of parts.entries()) {
    const { document: part, report } = await subset(source, Array.from({ length: entry.to - entry.from + 1 }, (_, k) => entry.from + k), { part: true });
    reports.push(report);
    if (!entry.front) part.setTitle(entry.title);
    items.push({ name: `${base}-${partName(entry, i, parts[0]).replace(/-+$/, '')}.pdf`, blob: new Blob([await part.save()], { type: 'application/pdf' }) });
  }
  const note = [assemblyNote(reports), ...notes].filter(Boolean).join(' ');
  return {
    ...(note ? { note } : {}),
    files: [await zipOutputs(`${base}-by-bookmarks`, items)],
    stats: { Bookmarks: bookmarks, Parts: items.length, Pages: total },
  };
});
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
  const file = requireFile(chosen);
  const bytes = await bytesOf(file);
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 1024)), header = start.match(/%PDF-[\d.]+/)?.[0] || '';
  const result = (verdict, valid, lines, stats = {}) => {
    const text = [verdict, ...lines].join('\n');
    return { text, stats: { Valid: valid, ...stats, ...(header ? { 'PDF version': header.replace('%PDF-', '') } : { Header: start.slice(0, 8).replace(/[^ -~]/g, '') || 'none' }) }, files: [download(safeName(file).replace(/\.pdf$/i, '') + '-validation.txt', text + '\n', 'text/plain')] };
  };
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
tools['pdf-color-adjust'] = tool('Rasterize pages and adjust colors: grayscale, invert, or black-and-white threshold (Stirling PDF “Adjust colors”).', [
  pdf, password, pageField, choice('mode', 'Adjustment', ['Grayscale', 'Invert', 'Black and white']),
  number('threshold', 'Black-and-white threshold (0–255)', 160, { min: 0, max: 255 }),
], async ({ files: chosen, password: key, pages: range, mode, threshold }, { signal, progress }) => {
  const file = requireFile(chosen);
  const source = await loadPDF(file, key, signal);
  const count = source.getPageCount();
  const selected = new Set(pages(range, count));
  const { document: out, report } = await assemblePdf(everyPage(source).map(entry => (selected.has(entry.index) ? standIn(entry) : entry)));
  const view = await withTicks(await pdfView(file, key), source, selected);
  try {
    for (const i of selected) {
      signal?.throwIfAborted();
      progress?.(`Adjusting page ${i + 1} of ${count}…`);
      const { canvas } = await renderPage(view, i, 1.5);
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
  } finally { await view.loadingTask.destroy(); }
  return {
    ...await savePDF(out, safeName(file).replace(/\.pdf$/i, '') + '-adjusted', report),
    stats: { Pages: count, Adjusted: selected.size, Mode: mode },
  };
});

// pdf-lib and pdf.js answer damaged objects with messages for programmers.
for (const id of Object.keys(tools).filter(id => id.startsWith('pdf-') || id === 'crop-marks')) {
  const { run } = tools[id];
  tools[id].run = async (...args) => {
    try { return await run(...args); } catch (error) {
      const raw = (error instanceof TypeError && !/fetch|import|module|\bload/i.test(error.message)) || (error instanceof RangeError && /stack/i.test(error.message)) || /^(?:Expected instance of|Attempted to convert)/.test(error?.message);
      throw raw ? new Error('This PDF has damaged parts that this tool cannot handle. Validate PDF can tell more.', { cause: error }) : error;
    }
  };
}
