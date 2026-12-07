import { files, text, field, number, choice, toggle, color, tool, download, bytesOf, basename, requireFile, formatNumber, clamp } from './schema.js';
import { imageOf, canvasOf, imageBlob, imageResult, imageCanvas } from './images.js';
import { renderMarkdown } from './text.js';

export const tools = {};
const pdf = files('application/pdf,.pdf', false, 'Choose a PDF');
const pdfs = { ...pdf, multiple: true, label: 'Choose PDFs' };
const pageField = field('pages', 'Pages or ranges (blank for all)', '', 'text', { placeholder: '1, 3–5, 8' });
const password = field('password', 'PDF password (if required)', '', 'password');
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
export async function pdfView(file, password = '') {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const request = pdfjs.getDocument({
    data: await bytesOf(file), password, isEvalSupported: false, enableXfa: false,
    cMapUrl: '/pdf-assets/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdf-assets/standard_fonts/',
    wasmUrl: '/pdf-assets/wasm/', iccUrl: '/pdf-assets/iccs/',
  });
  try { return await request.promise; }
  catch (error) { await request.destroy().catch(() => {}); throw error; }
}
async function renderPage(document, index, scale = 1.25) {
  const page = await document.getPage(index + 1);
  const viewport = page.getViewport({ scale });
  const canvas = canvasOf(Math.ceil(viewport.width), Math.ceil(viewport.height));
  await page.render({ canvas, viewport }).promise;
  return { canvas, page, viewport };
}
async function getText(document, index) {
  const page = await document.getPage(index + 1);
  const content = await page.getTextContent();
  return content.items.map(item => item.str != null ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim();
}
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
async function qpdf(file, args, signal) {
  const bytes = await bytesOf(file);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./qpdf-worker.js', import.meta.url), { type: 'module' });
    const cancel = () => finish(new Error('PDF task cancelled.'));
    function finish(error, output) {
      worker.terminate();
      signal?.removeEventListener('abort', cancel);
      if (error) reject(error);
      else resolve(output);
    }
    if (signal?.aborted) { cancel(); return; }
    signal?.addEventListener('abort', cancel, { once: true });
    worker.onmessage = ({ data }) => finish(data.error && new Error(data.error), data.output);
    worker.onerror = () => finish(new Error('The PDF engine could not start.'));
    worker.postMessage({ bytes, args }, [bytes.buffer]);
  });
}
async function loadPDF(file, key, signal) {
  const { PDFDocument } = await lib();
  const data = key ? await qpdf(file, [`--password=${key}`, '--decrypt', '/input.pdf', '/output.pdf'], signal) : await bytesOf(file);
  return PDFDocument.load(data, { updateMetadata: false });
}
async function subset(source, indices) {
  if (!indices.length) throw new Error('The output must contain at least one page.');
  const { PDFDocument } = await lib();
  const output = await PDFDocument.create();
  const selected = await output.copyPages(source, indices);
  for (const page of selected) output.addPage(page);
  return output;
}
async function savePDF(document, name) {
  return { stats: { Pages: document.getPageCount() }, files: [pdfDownload(name, await document.save())] };
}
tools['pdf-merge'] = tool('Combine PDFs in the order selected.', [pdfs, toggle('reverse', 'Reverse file order')], async ({ files, reverse }) => {
  requireFile(files, 'PDF');
  const { PDFDocument } = await lib();
  const result = await PDFDocument.create();
  for (const file of reverse ? [...files].reverse() : files) {
    const document = await loadPDF(file);
    for (const page of await result.copyPages(document, document.getPageIndices())) result.addPage(page);
  }
  return savePDF(result, 'merged');
}, press);
tools['pdf-interleave'] = tool('Alternate pages from two or more PDFs.', [pdfs], async ({ files }) => {
  if (files.length < 2) throw new Error('Select at least two PDFs.');
  const { PDFDocument } = await lib();
  const result = await PDFDocument.create();
  const inputs = [];
  for (const file of files) {
    const doc = await loadPDF(file);
    inputs.push(await result.copyPages(doc, doc.getPageIndices()));
  }
  for (let i = 0; i < Math.max(...inputs.map(item => item.length)); i++) {
    for (const group of inputs) if (group[i]) result.addPage(group[i]);
  }
  return savePDF(result, 'interleaved');
}, press);
tools['pdf-split'] = tool('Split a PDF by explicit page ranges or a fixed number of pages.', [pdf, password, field('ranges', 'Groups (use semicolons to separate output files)', '', 'text', { placeholder: '1–3; 5,7; 9–11' }), number('each', 'Pages per part (when groups are blank)', 1, { min: 1 })], async ({ files, password, ranges, each }, { signal }) => {
  const file = requireFile(files, 'PDF');
  const document = await loadPDF(file, password, signal);
  const count = document.getPageCount();
  const indexes = document.getPageIndices();
  const groups = ranges.trim() ? ranges.split(';').filter(group => group.trim()).map(value => pages(value, count)) :
    Array.from({ length: Math.ceil(count / each) }, (_, i) => indexes.slice(i * each, (i + 1) * each));
  if (!groups.length) throw new Error('Enter one or more page groups.');
  const results = [];
  for (const [i, group] of groups.entries()) results.push(pdfDownload(`${safeName(file)}-part-${i + 1}`, await (await subset(document, group)).save()));
  return { stats: { Parts: results.length }, files: results.length === 1 ? results : [await zipOutputs('split', results)] };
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
  return savePDF(await subset(document, order), safeName(file) + '-' + id.slice(4));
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
  'pdf-editor': ['Add text, a signature image, a highlight or a form value.', [choice('action', 'Edit', ['Text', 'Image', 'Highlight', 'Rectangle', 'Replace text', 'Redact', 'Fill form field', 'Rotate', 'Organize', 'Insert blank page']), note, optionalImage, field('formField', 'Form field name'), ...rectangle, sizeField, inkField, opacityField]],
  'pdf-studio': ['Organize pages, stamp a document, draw annotations, or fill a form field.', [choice('action', 'Edit', ['Organize', 'Text', 'Image', 'Highlight', 'Rectangle', 'Replace text', 'Redact', 'Fill form field', 'Rotate', 'Insert blank page']), note, optionalImage, field('formField', 'Form field name'), ...rectangle, sizeField, inkField, opacityField]],
};
function pdfColor(value, rgb) {
  const [r, g, b] = value.match(/[a-f\d]{2}/gi).map(part => parseInt(part, 16) / 255);
  return rgb(r, g, b);
}
async function annotate(document, indices, values, id) {
  const { StandardFonts, rgb, degrees, PDFName } = await lib();
  const font = await document.embedFont(id === 'pdf-sign' ? StandardFonts.TimesRomanItalic : StandardFonts.Helvetica);
  const ink = pdfColor(values.ink || '#222222', rgb);
  const size = values.size || 14;
  if (id === 'pdf-remove-metadata') {
    const info = document.context.trailerInfo.Info;
    if (info) document.context.delete(info);
    delete document.context.trailerInfo.Info;
    document.catalog.delete(PDFName.of('Metadata'));
    return;
  }
  if (id === 'pdf-flatten') {
    document.getForm().flatten();
    return;
  }
  if (values.action === 'Fill form field') {
    const form = document.getForm();
    const field = form.getField(values.formField);
    if (typeof field.setText === 'function') field.setText(values.label);
    else if (typeof field.select === 'function') field.select(values.label);
    else if (typeof field.check === 'function') /^(?:yes|on|true|1)$/i.test(values.label) ? field.check() : field.uncheck();
    else throw new Error('This form field type requires another editor.');
    return;
  }
  let illustration;
  if (values.overlay?.length && (id === 'pdf-sign' || values.action === 'Image')) {
    const source = await imageOf(values.overlay[0]);
    try { illustration = await document.embedPng(await (await imageBlob(imageCanvas(source))).arrayBuffer()); }
    finally { source.close?.(); }
  } else if (values.action === 'Image') throw new Error('Choose an image for the overlay.');
  for (const [order, index] of indices.entries()) {
    const page = document.getPage(index);
    const { width, height } = page.getSize();
    const y = height - (values.y || 0);
    const x = values.x || 0;
    const draw = (content, options) => page.drawText(content, { font, size, color: ink, opacity: (values.opacity ?? 100) / 100, maxWidth: Math.max(1, width - 36 - (options.x || 0)), ...options });
    if (id === 'pdf-rotate' || values.action === 'Rotate') page.setRotation(degrees((page.getRotation().angle + Number(values.rotation || 90)) % 360));
    else if (id === 'pdf-crop') {
      if (x + values.width > width || values.y + values.height > height) throw new Error(`The crop extends past page ${index + 1}.`);
      page.setCropBox(x, y - values.height, values.width, values.height);
    } else if (id === 'pdf-watermark') draw(values.label, { x: Math.max(15, (width - font.widthOfTextAtSize(values.label, size) * .82) / 2), y: height * .43, rotate: degrees(32) });
    else if (id === 'pdf-page-numbers' || id === 'pdf-bates') {
      const stamp = id === 'pdf-bates' ? values.prefix + String(values.start + order).padStart(values.digits, '0') : String(values.start + order);
      draw(stamp, { x: Math.max(10, width - 36 - font.widthOfTextAtSize(stamp, size)), y: 21 });
    } else if (id === 'pdf-header-footer') {
      if (values.header) draw(values.header, { x: 36, y: height - 36 });
      if (values.footer) draw(values.footer, { x: 36, y: 24 });
    } else if (id === 'pdf-add-date') draw(values.date || new Date().toISOString().split('T')[0], { x, y: y - size });
    else if (illustration) {
      const scaled = illustration.scaleToFit(values.width || 180, values.height || 100);
      page.drawImage(illustration, { x, y: y - scaled.height, ...scaled });
    } else if (['Rectangle', 'Highlight'].includes(values.action)) {
      const highlight = values.action === 'Highlight';
      page.drawRectangle({ x, y: y - values.height, width: values.width, height: values.height, ...(highlight ? { color: rgb(1, .9, .24), opacity: Math.min(.45, (values.opacity ?? 100) / 100) } : { borderColor: ink, borderWidth: 2 }) });
    } else if (values.action === 'Replace text') {
      page.drawRectangle({ x, y: y - values.height, width: values.width, height: values.height, color: rgb(1, 1, 1) });
      if (values.label) draw(values.label, { x, y: y - size });
    } else if (values.label) draw(values.label, { x, y: y - size });
  }
}
for (const [id, [description, fields]] of Object.entries(layoutOps)) tools[id] = tool(description, [pdf, password, ...(['pdf-flatten', 'pdf-remove-metadata'].includes(id) ? [] : [pageField]), ...fields], async (values, context) => {
  const { signal } = context;
  if (values.action === 'Redact') return tools['pdf-redact'].run({ ...values, ink: '#000000' }, context);
  const file = requireFile(values.files, 'PDF');
  const document = await loadPDF(file, values.password, signal);
  const indices = pages(values.pages || '', document.getPageCount());
  if (values.action === 'Organize') return savePDF(await subset(document, indices), safeName(file) + '-organized');
  if (values.action === 'Insert blank page') {
    const original = document.getPage(indices.at(-1));
    document.insertPage(indices.at(-1) + 1, [original.getWidth(), original.getHeight()]);
    return savePDF(document, safeName(file) + '-edited');
  }
  await annotate(document, [...new Set(indices)], values, id);
  return savePDF(document, safeName(file) + '-edited');
}, press);

for (const [id, action] of Object.entries({
  'pdf-compress': 'Compress', 'pdf-unlock': 'Unlock', 'pdf-protect': 'Protect', 'pdf-change-password': 'Change password', 'pdf-restrict': 'Restrict permissions',
})) {
  tools[id] = tool({
    Compress: 'Recompress PDF streams and pack structural objects into smaller object streams.',
    Unlock: 'Remove encryption using the current document password.',
    Protect: 'Encrypt a PDF with AES-256 using a new password.',
    'Change password': 'Replace an existing PDF password with a new password.',
    'Restrict permissions': 'Encrypt a PDF and set printing and editing permission flags.',
  }[action], [pdf, password, ...(['pdf-protect', 'pdf-change-password', 'pdf-restrict'].includes(id) ? [
    field('newKey', id === 'pdf-restrict' ? 'Open password (optional)' : 'New reader password', '', 'password'),
    field('owner', id === 'pdf-restrict' ? 'Owner password' : 'Owner password (optional)', '', 'password'),
  ] : []), ...(id === 'pdf-restrict' ? [toggle('print', 'Allow printing'), toggle('modify', 'Allow editing'), toggle('copy', 'Allow copying')] : [])], async (values, { signal, progress }) => {
    const file = requireFile(values.files, 'PDF');
    const args = [...(values.password ? [`--password=${values.password}`] : []), '/input.pdf'];
    if (id === 'pdf-compress') args.push('--recompress-flate', '--compression-level=9', '--object-streams=generate', '--optimize-images');
    else if (id === 'pdf-unlock') args.push('--decrypt');
    else {
      if (id === 'pdf-restrict') {
        if (!values.owner || values.owner === values.newKey) throw new Error('Enter an owner password that differs from the open password.');
      } else if (!values.newKey && !values.owner) throw new Error('Enter a new reader or owner password.');
      args.push('--encrypt', values.newKey, values.owner || values.newKey, '256');
      if (id === 'pdf-restrict') args.push(`--print=${values.print ? 'full' : 'none'}`, `--modify=${values.modify ? 'all' : 'none'}`, `--extract=${values.copy ? 'y' : 'n'}`);
      args.push('--');
    }
    progress('Processing PDF streams…');
    const output = await qpdf(file, [...args, '/output.pdf'], signal);
    return { stats: { Original: formatNumber(file.size) + ' bytes', Result: formatNumber(output.length) + ' bytes' }, files: [pdfDownload(safeName(file) + '-' + id.slice(4), output)] };
  }, press);
}

for (const id of ['pdf-viewer', 'pdf-presentation', 'pdf-screenshot', 'pdf-to-images', 'pdf-to-png', 'pdf-to-jpg', 'pdf-to-webp']) {
  const all = id.startsWith('pdf-to-');
  const slides = id === 'pdf-presentation';
  const format = id === 'pdf-to-jpg' ? 'JPEG' : id === 'pdf-to-webp' ? 'WebP' : 'PNG';
  tools[id] = tool(slides ? 'Present PDF pages full screen and navigate with the keyboard.' : all ? 'Render selected PDF pages as image files.' : 'Render a selected PDF page with zoom and optional text search.', [pdf, password, all ? pageField : pageNumber, numbers('scale', 'Render scale', 1.25, .25, 4), ...(!all && !slides ? [field('query', 'Search text (optional)')] : []), ...(id === 'pdf-to-images' ? [choice('format', 'Output format', ['PNG', 'JPEG', 'WebP'])] : [])], async (values, { progress }) => {
    const file = requireFile(values.files, 'PDF');
    const view = await pdfView(file, values.password);
    try {
      const indices = pages(all ? values.pages : String(values.page), view.numPages);
      const output = [];
      for (const [order, index] of indices.entries()) {
        progress(`Rendering page ${order + 1} of ${indices.length}…`);
        const { canvas } = await renderPage(view, index, values.scale);
        if (slides) return { canvas, stats: { Page: index + 1, Pages: view.numPages }, presentation: { page: index + 1, pages: view.numPages } };
        if (id === 'pdf-viewer') {
          const query = values.query.trim().toLowerCase();
          const matches = [];
          if (query) for (let i = 0; i < view.numPages; i++) if ((await getText(view, i)).toLowerCase().includes(query)) matches.push(i + 1);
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
    return { stats: { Pages: indices.length, Words: output.trim() ? output.trim().split(/\s+/).length : 0 }, ...(id === 'pdf-word-counter' ? {} : { text: exported, files: [download(safeName(file) + '.' + format, exported, format === 'html' ? 'text/html' : 'text/plain')] }) };
  } finally { await document.loadingTask.destroy(); }
}, press);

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
for (const [id, description] of Object.entries(inspections)) tools[id] = tool(description, [id === 'pdf-page-counter' ? pdfs : pdf, password], async ({ files, password }) => {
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
    const view = await pdfView(file, password);
    try {
      const attachments = await view.getAttachments();
      const entries = attachments ? [...attachments] : [];
      const downloads = [];
      for (const [id, item] of entries) {
        const content = item.content ?? await view.getAttachmentContent(id);
        if (!content) throw new Error(`Unable to read attachment "${item.filename}".`);
        downloads.push(download(item.filename.split(/[\\/]/).at(-1), content));
      }
      return { stats: { Attachments: entries.length }, files: downloads };
    } finally { await view.loadingTask.destroy(); }
  }
  const document = await loadPDF(file, password);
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
    const header = await file.slice(0, 1024).text();
    stats.Version = header.match(/%PDF-([\d.]+)/)?.[1] || 'Unknown';
    if (id === 'pdf-structure') stats.Objects = document.context.enumerateIndirectObjects().length;
    if (id !== 'pdf-version') {
      stats.Title = document.getTitle() || '—';
      stats.Author = document.getAuthor() || '—';
      stats.Producer = document.getProducer() || '—';
    }
  }
  return { stats, table: { headers: ['Page', 'Width (pt)', 'Height (pt)', 'Rotation'], rows: document.getPages().map((page, i) => [i + 1, page.getWidth(), page.getHeight(), page.getRotation().angle]) } };
}, press);
tools['pdf-delete-blank'] = tool('Detect visually blank pages and remove them.', [pdf, password, numbers('threshold', 'Maximum marked area (%)', .08, 0, 10)], async ({ files, password, threshold }, { progress }) => {
  const file = requireFile(files, 'PDF');
  const view = await pdfView(file, password);
  try {
    const keep = [];
    for (let i = 0; i < view.numPages; i++) {
      progress(`Checking page ${i + 1} of ${view.numPages}…`);
      const { canvas } = await renderPage(view, i, .25);
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      let marked = 0;
      for (let n = 0; n < data.length; n += 4) if (data[n] + data[n + 1] + data[n + 2] < 690) marked++;
      if (100 * marked / (data.length / 4) > threshold) keep.push(i);
    }
    return savePDF(await subset(await loadPDF(file, password), keep), 'without-blank-pages');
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
  const first = await pdfView(requireFile(files, 'first PDF'), password);
  let second;
  try {
    second = await pdfView(requireFile(other, 'second PDF'), password);
    const stats = { 'Original pages': first.numPages, 'Compared pages': second.numPages };
    if (mode === 'Text') {
      const one = (await documentText(first, pages('', first.numPages))).join('\n\n');
      const two = (await documentText(second, pages('', second.numPages))).join('\n\n');
      const { diffLines } = await import('diff');
      return { stats, diff: diffLines(one, two) };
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
  const view = await pdfView(file, password);
  try {
    const { PDFDocument } = await lib();
    const origin = await loadPDF(file, password);
    const output = await PDFDocument.create();
    const selected = new Set(pages(range, view.numPages));
    const safePages = view.numPages - selected.size;
    for (let i = 0; i < view.numPages; i++) {
      if (!selected.has(i)) {
        const [page] = await output.copyPages(origin, [i]);
        output.addPage(page);
        continue;
      }
      progress(`Redacting page ${i + 1} of ${view.numPages}…`);
      const scale = 2;
      const { canvas } = await renderPage(view, i, scale);
      if (x + width > canvas.width / scale || y + height > canvas.height / scale) throw new Error(`The rectangle falls outside page ${i + 1}.`);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = ink;
      ctx.fillRect(x * scale, y * scale, width * scale, height * scale);
      const data = await imageBlob(canvas, 'PNG');
      const image = await output.embedPng(await data.arrayBuffer());
      const page = output.addPage([canvas.width / scale, canvas.height / scale]);
      page.drawImage(image, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
    }
    return { ...await savePDF(output, safeName(file) + '-redacted'), note: `Rasterized ${selected.size} pages. ${safePages} pages were copied without redaction.` };
  } finally { await view.loadingTask.destroy(); }
}, press);

tools['pdf-images'] = tool('Extract embedded raster images from selected PDF pages.', [pdf, password, pageField], async ({ files, password, pages: range }) => {
  const file = requireFile(files, 'PDF');
  const document = await pdfView(file, password);
  const { OPS, ImageKind } = await import('pdfjs-dist');
  const extracted = [];
  const seen = new Set();
  try {
    for (const i of pages(range, document.numPages)) {
      const page = await document.getPage(i + 1);
      const operators = await page.getOperatorList();
      for (const [index, fn] of operators.fnArray.entries()) {
        if (![OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageXObjectRepeat].includes(fn)) continue;
        const payload = operators.argsArray[index][0];
        if (typeof payload === 'string' && seen.has(payload)) continue;
        const pool = typeof payload === 'string' && payload.startsWith('g_') ? page.commonObjs : page.objs;
        const source = typeof payload === 'string' ? await new Promise(resolve => pool.get(payload, resolve)) : payload;
        if (!source?.width || !source?.height) continue;
        if (typeof payload === 'string') seen.add(payload);
        const canvas = canvasOf(source.width, source.height);
        const ctx = canvas.getContext('2d');
        if (source.bitmap) ctx.drawImage(source.bitmap, 0, 0);
        else if (source.data) {
          const pixels = ctx.createImageData(source.width, source.height);
          const colors = source.kind === ImageKind.RGBA_32BPP ? 4 : source.kind === ImageKind.RGB_24BPP ? 3 : 0;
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
        } else continue;
        extracted.push(download(`page-${i + 1}-image-${extracted.length + 1}.png`, await imageBlob(canvas)));
      }
    }
    return { stats: { Images: extracted.length }, files: extracted.length > 4 ? [await zipOutputs('embedded-images', extracted)] : extracted };
  } finally { await document.loadingTask.destroy(); }
}, press);

const pageSizes = { Letter: [612, 792], A4: [595.28, 841.89], A3: [841.89, 1190.55], Legal: [612, 1008] };
const paper = choice('paper', 'Paper size', Object.keys(pageSizes));
const margin = numbers('margin', 'Margin (points)', 36, 0, 300);
for (const id of ['pdf-n-up', 'pdf-booklet', 'pdf-resize', 'pdf-margins']) {
  tools[id] = tool('Lay out PDF pages on new paper with the chosen scale and margins.', [pdf, password, paper, margin, ...(id === 'pdf-n-up' ? [number('columns', 'Columns', 2, { min: 1, max: 8 }), number('rows', 'Rows', 2, { min: 1, max: 8 })] : [])], async ({ files, password, paper, margin, columns = 1, rows = 1 }) => {
    const file = requireFile(files, 'PDF');
    const origin = await loadPDF(file, password);
    const { PDFDocument } = await lib();
    const output = await PDFDocument.create();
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
    for (const [i, index] of sequence.entries()) {
      const position = i % (columns * rows);
      if (position === 0) output.addPage(dimensions);
      if (index == null) continue;
      const target = output.getPage(output.getPageCount() - 1);
      const originalPage = origin.getPage(index);
      if (!originalPage.node.Contents()) continue;
      const source = await output.embedPage(originalPage);
      const scaled = source.scale(Math.min(columnWidth / source.width, rowHeight / source.height));
      target.drawPage(source, {
        x: margin + position % columns * columnWidth + (columnWidth - scaled.width) / 2,
        y: h - margin - (Math.floor(position / columns) + 1) * rowHeight + (rowHeight - scaled.height) / 2,
        ...scaled,
      });
    }
    return savePDF(output, safeName(file) + '-layout');
  }, press);
}
tools['images-to-pdf'] = tool('Combine images as pages in a single PDF.', [files('image/*,.heic,.heif,.svg', true, 'Choose images'), paper, margin], async ({ files, paper, margin }) => {
  requireFile(files, 'source image');
  const { PDFDocument } = await lib();
  const output = await PDFDocument.create();
  for (const file of files) {
    const source = await imageOf(file);
    try {
      const image = await output.embedPng(await (await imageBlob(imageCanvas(source))).arrayBuffer());
      const page = output.addPage(pageSizes[paper]);
      const size = image.scaleToFit(page.getWidth() - margin * 2, page.getHeight() - margin * 2);
      page.drawImage(image, { x: (page.getWidth() - size.width) / 2, y: (page.getHeight() - size.height) / 2, ...size });
    } finally { source.close?.(); }
  }
  return savePDF(output, 'images');
}, press);

for (const id of ['pdf-editor', 'pdf-studio', 'pdf-annotate', 'pdf-sign', 'pdf-redact', 'pdf-crop']) {
  tools[id].preview = async values => {
    const file = requireFile(values.files, 'PDF');
    const document = await pdfView(file, values.password);
    try {
      const index = pages(values.pages || '', document.numPages)[0];
      const { canvas, viewport } = await renderPage(document, index, 1.1);
      if (values.width && values.height) {
        const ctx = canvas.getContext('2d');
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = '#db3f55';
        ctx.lineWidth = 2;
        ctx.strokeRect(values.x * viewport.scale, values.y * viewport.scale, values.width * viewport.scale, values.height * viewport.scale);
      }
      return {
        canvas,
        note: `Page ${index + 1} preview. Click the page to set a new position, then run the tool to export.`,
        placement: { scale: viewport.scale },
      };
    } finally { await document.loadingTask.destroy(); }
  };
}
