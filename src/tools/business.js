import { text, field, number, files, choice, tool, download, precision, basename, requireFile } from './schema.js';
import { renderMarkdown } from './text.js';

export const tools = {};
const num = (id, label, value, min = 0) => number(id, label, value, { min, step: 'any' });
const nonzero = value => { if (!value) throw new Error('A divisor must be nonzero.'); return value; };
const percent = value => precision(value * 100) + '%';
const metric = {
  'profit-margin': ['Calculate net profit, margin and markup from cost and selling price.', [['cost', 'Cost', 60], ['price', 'Selling price', 100]], ({ cost, price }) => ({ Profit: price - cost, Margin: percent((price - cost) / nonzero(price)), Markup: percent((price - cost) / nonzero(cost)) })],
  'markup-calculator': ['Calculate selling price and margin after a percentage markup.', [['cost', 'Cost', 60], ['rate', 'Markup (%)', 35]], ({ cost, rate }) => ({ Price: cost * (1 + rate / 100), Profit: cost * rate / 100, Margin: percent(rate / (100 + rate)) })],
  'break-even-calculator': ['Calculate the units and revenue needed to cover fixed costs.', [['cost', 'Fixed cost', 1000], ['variable', 'Variable cost per unit', 16], ['price', 'Selling price', 25]], ({ cost, variable, price }) => {
    if (price <= variable) throw new Error('Price must exceed variable cost.');
    const units = Math.ceil(cost / (price - variable));
    return { Units: units, Revenue: units * price, 'Per-unit contribution': price - variable };
  }],
  'revenue-calculator': ['Project sales revenue and net revenue after refunds.', [['price', 'Price per unit', 49], ['count', 'Units sold', 100], ['refund', 'Refund share (%)', 4]], ({ price, count, refund }) => ({ Revenue: price * count, 'After refunds': price * count * (1 - refund / 100) })],
  'commission-calculator': ['Calculate commission from sales and rate.', [['sales', 'Sales', 5000], ['rate', 'Commission (%)', 8], ['base', 'Base pay', 0]], ({ sales, rate, base }) => ({ Commission: sales * rate / 100, 'Total pay': base + sales * rate / 100 })],
  'salary-calculator': ['Convert gross hourly, weekly, monthly and annual pay.', [['hourly', 'Hourly rate', 35], ['hours', 'Weekly hours', 40], ['weeks', 'Paid weeks per year', 52]], ({ hourly, hours, weeks }) => ({ Weekly: hourly * hours, Monthly: hourly * hours * weeks / 12, Annual: hourly * hours * weeks })],
  'roi-calculator': ['Measure return on investment from initial and final values.', [['cost', 'Investment', 10000], ['value', 'Final value', 13000]], ({ cost, value }) => ({ Gain: value - cost, ROI: percent((value - cost) / nonzero(cost)) })],
  'roas-calculator': ['Measure revenue per unit of advertising spend.', [['sales', 'Attributed revenue', 4500], ['cost', 'Ad spend', 1000]], ({ sales, cost }) => ({ ROAS: precision(sales / nonzero(cost)) + '×', 'Revenue less spend': sales - cost })],
  'conversion-rate': ['Measure conversions as a percentage of visits.', [['visits', 'Visits', 5000], ['count', 'Conversions', 125]], ({ visits, count }) => ({ 'Conversion rate': percent(count / nonzero(visits)) })],
  'ctr-calculator': ['Calculate clicks as a percentage of impressions.', [['impressions', 'Impressions', 25000], ['clicks', 'Clicks', 874]], ({ impressions, clicks }) => ({ CTR: percent(clicks / nonzero(impressions)) })],
  'cpm-calculator': ['Calculate advertising cost per thousand impressions.', [['impressions', 'Impressions', 25000], ['cost', 'Cost', 150]], ({ impressions, cost }) => ({ CPM: cost * 1000 / nonzero(impressions) })],
  'cpc-calculator': ['Calculate cost per advertising click.', [['clicks', 'Clicks', 700], ['cost', 'Cost', 150]], ({ clicks, cost }) => ({ CPC: cost / nonzero(clicks) })],
  'freelance-rate-calculator': ['Estimate the billable rate needed to cover income and overhead.', [['salary', 'Annual income goal', 72000], ['overhead', 'Annual expenses', 6500], ['billable', 'Annual billable hours', 1300]], ({ salary, overhead, billable }) => ({ 'Minimum hourly rate': (salary + overhead) / nonzero(billable), 'Annual revenue goal': salary + overhead })],
};
for (const [id, [description, fields, calculate]] of Object.entries(metric)) tools[id] = tool(description, fields.map(params => num(...params)), values => ({
  stats: Object.fromEntries(Object.entries(calculate(values)).map(([key, value]) => [key, typeof value === 'number' ? precision(value) : value])),
}), { auto: true, live: true, action: 'Calculate' });

async function fonts(document) {
  const [{ default: fontkit }, { default: normal }, { default: bold }] = await Promise.all([
    import('@pdf-lib/fontkit'),
    import('@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff?url'),
    import('@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff?url'),
  ]);
  document.registerFontkit(fontkit);
  return Promise.all([normal, bold].map(async url => document.embedFont(await (await fetch(url)).arrayBuffer(), { subset: true })));
}
function wordsForWidth(value, width, font, size) {
  return String(value).split(/\r?\n/).flatMap(line => {
    let current = '';
    const result = [];
    for (const word of line.split(/\s+/)) {
      const next = current ? current + ' ' + word : word;
      if (current && font.widthOfTextAtSize(next, size) > width) { result.push(current); current = word; }
      else current = next;
      while (current.length > 1 && font.widthOfTextAtSize(current, size) > width) {
        const chars = [...current];
        let count = Math.max(1, Math.floor(chars.length * width / font.widthOfTextAtSize(current, size)));
        while (count > 1 && font.widthOfTextAtSize(chars.slice(0, count).join(''), size) > width) count--;
        result.push(chars.slice(0, count).join('')); current = chars.slice(count).join('');
      }
    }
    return [...result, current];
  });
}
const paperSizes = { Letter: [612, 792], A4: [595.28, 841.89], A5: [419.53, 595.28], Legal: [612, 1008] };
export async function documentPDF(blocks, { paper = 'Letter', title = '', margin = 48, landscape = false } = {}) {
  const { PDFDocument, rgb } = await import('pdf-lib');
  const document = await PDFDocument.create();
  const [regular, bold] = await fonts(document);
  const dimensions = landscape ? [...paperSizes[paper]].reverse() : paperSizes[paper];
  const [width, height] = dimensions;
  let page = document.addPage(dimensions);
  let cursor = height - margin;
  if (title) document.setTitle(title);
  const ink = rgb(.13, .18, .15);
  const subdued = rgb(.27, .36, .30);
  function advance() { page = document.addPage(dimensions); cursor = height - margin; }
  function ensure(required) { if (cursor - required < margin) advance(); }
  function drawLine(value, position, size, font, color = ink) {
    if (value.trim()) page.drawText(value, { x: position, y: cursor - size, font, size, color });
  }
  for (const block of blocks) {
    if (block.type === 'page') { advance(); continue; }
    if (block.type === 'image') {
      const response = await fetch(block.source);
      const payload = await response.arrayBuffer();
      const embedded = block.source.startsWith('data:image/png') ? await document.embedPng(payload) : await document.embedJpg(payload);
      const scaled = embedded.scaleToFit(width - margin * 2, (height - margin * 2) * .7);
      ensure(scaled.height + 15);
      page.drawImage(embedded, { x: margin, y: cursor - scaled.height, ...scaled });
      cursor -= scaled.height + 12;
      continue;
    }
    if (block.type === 'table') {
      const widths = block.widths || Array.from({ length: block.headers.length }, () => 1 / block.headers.length);
      const tableWidth = width - margin * 2;
      const header = () => {
        page.drawRectangle({ x: margin, y: cursor - 25, width: tableWidth, height: 25, color: rgb(.91, .94, .88) });
        let x = margin + 7;
        for (const [i, heading] of block.headers.entries()) { drawLine(heading, x, 10, bold); x += tableWidth * widths[i]; }
        cursor -= 28;
      };
      ensure(60);
      header();
      for (const row of block.rows) {
        const groups = row.map((value, i) => wordsForWidth(value, tableWidth * widths[i] - 14, regular, 10));
        const lineCount = Math.max(...groups.map(group => group.length));
        if (cursor - (lineCount * 13 + 9) < margin) { advance(); header(); }
        for (let i = 0; i < lineCount; i++) {
          let x = margin + 7;
          if (cursor - 13 < margin) { advance(); header(); }
          for (const [index, group] of groups.entries()) { drawLine(group[i] || '', x, 10, regular); x += tableWidth * widths[index]; }
          cursor -= 13;
        }
        cursor -= 8;
        page.drawLine({ start: { x: margin, y: cursor + 2 }, end: { x: width - margin, y: cursor + 2 }, color: rgb(.83, .87, .81), thickness: .5 });
      }
      cursor -= 8;
      continue;
    }
    const font = block.type === 'heading' ? bold : regular;
    const size = block.size || (block.type === 'heading' ? 19 : 11);
    const lines = wordsForWidth(block.text || '', width - margin * 2, font, size);
    for (const line of lines) {
      ensure(size * 1.4);
      drawLine(line, margin, size, font, block.type === 'muted' ? subdued : ink);
      cursor -= size * 1.4;
    }
    cursor -= block.type === 'heading' ? 13 : 6;
  }
  for (const [i, page] of document.getPages().entries()) page.drawText(String(i + 1), { x: width - margin, y: 23, font: regular, size: 9, color: subdued });
  return document.save();
}
const docTypes = {
  'invoice-generator': 'Invoice', 'receipt-generator': 'Receipt', 'quote-generator': 'Quote', 'bill-generator': 'Bill',
  'expense-report': 'Expense report', 'packing-slip': 'Packing slip', 'purchase-order': 'Purchase order',
  'proforma-invoice': 'Pro forma invoice', 'credit-note': 'Credit note',
};
for (const [id, title] of Object.entries(docTypes)) {
  const price = id !== 'packing-slip';
  tools[id] = tool(`Prepare a printable ${title.toLowerCase()} with line items and optional notes.`, [
    field('identifier', 'Document number', '001'), field('date', 'Date', new Date().toISOString().slice(0, 10), 'date'),
    text('sender', 'From'), text('recipient', 'To'), text('items', price ? 'Items CSV (description, quantity, unit price)' : 'Items CSV (description, quantity)', price ? 'Example item,1,25.00' : 'Example item,1'),
    ...(price ? [choice('currency', 'Currency', ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY', 'INR', 'CHF']), num('tax', 'Tax (%)', 0), num('discount', 'Discount (%)', 0)] : []),
    text('notes', 'Notes or payment terms'),
  ], async ({ identifier, date, sender, recipient, items, currency, tax = 0, discount = 0, notes }) => {
    if (discount > 100) throw new Error('Discount must be at most 100%.');
    const { default: Papa } = await import('papaparse');
    const parsed = Papa.parse(items, { delimiter: ',', skipEmptyLines: 'greedy' });
    if (parsed.errors.length || !parsed.data.length) throw new Error('Enter one or more item rows.');
    const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD' });
    const rows = parsed.data.map(row => {
      const [description, qty, value] = row;
      const quantity = Number(qty), rate = price ? Number(value) : 0;
      if (!description?.trim() || !qty?.trim() || price && !value?.trim() || !Number.isFinite(quantity) || !Number.isFinite(rate) || quantity < 0 || rate < 0) throw new Error('Each item needs a description, nonnegative quantity, and a unit price where applicable.');
      return [description, quantity, rate, quantity * rate];
    });
    const table = { type: 'table', headers: price ? ['Item', 'Qty', 'Unit amount', 'Amount'] : ['Item', 'Qty'], rows: rows.map(([description, qty, rate, total]) => price ? [description, qty, money.format(rate), money.format(total)] : [description, qty]), widths: price ? [.47, .1, .21, .22] : [.8, .2] };
    const subtotal = rows.reduce((sum, row) => sum + row[3], 0);
    const taxed = subtotal * (1 - discount / 100);
    const total = taxed * (1 + tax / 100);
    const blocks = [
      { text: title, type: 'heading', size: 30 }, { text: [identifier && '#' + identifier, date].filter(Boolean).join(' · '), type: 'muted' },
      ...(sender.trim() ? [{ type: 'heading', text: 'From', size: 13 }, { text: sender }] : []),
      ...(recipient.trim() ? [{ type: 'heading', text: 'To', size: 13 }, { text: recipient }] : []),
      table,
      ...(price ? [{ text: `Subtotal  ${money.format(subtotal)}\nDiscount  ${money.format(subtotal - taxed)}\nTax  ${money.format(total - taxed)}` }, { type: 'heading', text: `Total  ${money.format(total)}`, size: 16 }] : []),
      ...(notes.trim() ? [{ type: 'heading', text: 'Notes', size: 13 }, { text: notes }] : []),
    ];
    const pdf = await documentPDF(blocks, { title });
    return { stats: { Items: rows.length, ...(price ? { Total: money.format(total) } : {}) }, files: [download(id + '.pdf', pdf, 'application/pdf')] };
  }, { action: 'Create PDF' });
}

tools['invoice-hours'] = tool('Turn billable hours, an hourly rate and tax into a downloadable invoice.', [
  field('identifier', 'Invoice number', '001'), field('date', 'Date', new Date().toISOString().slice(0, 10), 'date'),
  text('sender', 'From'), text('recipient', 'Bill to'), field('description', 'Service', 'Billable work'),
  num('hours', 'Hours', 25), num('rate', 'Hourly rate', 80), num('tax', 'Tax (%)', 0),
  choice('currency', 'Currency', ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY', 'INR', 'CHF']), text('notes', 'Notes or payment terms'),
], async ({ description, hours, rate, ...values }) => {
  const { default: Papa } = await import('papaparse');
  const items = Papa.unparse([[description, hours, rate]]);
  const invoice = await tools['invoice-generator'].run({ ...values, discount: 0, items });
  invoice.files[0].name = 'timesheet-invoice.pdf';
  return invoice;
}, { action: 'Create PDF' });

export function htmlBlocks(markup) {
  const doc = new DOMParser().parseFromString(markup, 'text/html');
  const blocks = [];
  function visit(node) {
    if (node.nodeType === 3) { if (node.textContent.trim()) blocks.push({ text: node.textContent.trim() }); return; }
    if (node.nodeType !== 1) return;
    const tag = node.tagName;
    if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT'].includes(tag)) return;
    const value = node.textContent.trim();
    if (tag === 'IMG') {
      const source = node.getAttribute('src') || '';
      if (/^data:image\/(?:png|jpeg);base64,/i.test(source)) blocks.push({ type: 'image', source });
    } else if (/^H[1-6]$/.test(tag)) blocks.push({ type: 'heading', size: 24 - Number(tag[1]) * 2, text: value });
    else if (tag === 'TABLE') {
      const rows = [...node.querySelectorAll('tr')].map(row => [...row.cells].map(cell => cell.textContent.trim()));
      if (rows.length && rows[0].length && rows[0].length <= 10) {
        const size = rows[0].length;
        blocks.push({ type: 'table', headers: rows[0], rows: rows.slice(1).map(row => Array.from({ length: size }, (_, i) => row[i] || '')) });
      }
    } else if (tag === 'LI') blocks.push({ text: '• ' + value });
    else if (['P', 'PRE', 'BLOCKQUOTE', 'CODE'].includes(tag)) {
      const content = [...node.childNodes].map(child => child.nodeName === 'BR' ? '\n' : child.textContent).join('').trim();
      if (content) blocks.push({ text: content });
      for (const image of node.querySelectorAll('img')) visit(image);
    } else for (const child of node.childNodes) visit(child);
  }
  for (const node of doc.body.childNodes) visit(node);
  return blocks;
}
const paper = choice('paper', 'Page size', Object.keys(paperSizes));
const documentTypes = {
  'text-to-pdf': ['Text', '.txt,text/plain'],
  'markdown-to-pdf': ['Markdown', '.md,.markdown,text/markdown'],
  'html-to-pdf': ['HTML', '.html,.htm,text/html'],
  'docx-to-pdf': ['DOCX', '.docx'],
  'pptx-to-pdf': ['PPTX', '.pptx'],
};
for (const [id, [format, mime]] of Object.entries(documentTypes)) {
  const office = format === 'DOCX' || format === 'PPTX';
  tools[id] = tool(`Convert local ${format} content to a paginated PDF.`, [...(office ? [] : [text('input', format)]), files(mime, false, 'Open ' + format + ' file'), paper, field('title', 'Document title (optional)')], async ({ input, files, paper, title }) => {
    let blocks, note;
    const file = files[0];
    if (format === 'DOCX') {
      const { default: mammoth } = await import('mammoth/mammoth.browser.js');
      const content = await mammoth.convertToHtml({ arrayBuffer: await requireFile(files, 'DOCX').arrayBuffer() });
      blocks = htmlBlocks(content.value);
      note = 'This export preserves document content and basic structure. Complex Word layout may change.';
    } else if (format === 'PPTX') {
      const { ZipReader, BlobReader, TextWriter } = await import('@zip.js/zip.js');
      const reader = new ZipReader(new BlobReader(requireFile(files, 'PPTX')));
      try {
        const slides = (await reader.getEntries()).filter(entry => /^ppt\/slides\/slide\d+\.xml$/.test(entry.filename))
          .sort((a, b) => Number(a.filename.match(/(\d+)\.xml$/)[1]) - Number(b.filename.match(/(\d+)\.xml$/)[1]));
        blocks = [];
        for (const [i, slide] of slides.entries()) {
          if (i > 0) blocks.push({ type: 'page' });
          const xml = new DOMParser().parseFromString(await slide.getData(new TextWriter(), { useWebWorkers: false }), 'application/xml');
          const content = [...xml.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/main', 'p')].map(node => node.textContent.trim()).filter(Boolean);
          blocks.push({ type: 'heading', text: content[0] || 'Slide ' + (i + 1) }, ...content.slice(1).map(text => ({ text })));
        }
      } finally { await reader.close(); }
      note = 'This export preserves slide order and text using a simple layout. Artwork and presentation effects require a desktop presentation app.';
    } else {
      const source = file ? await file.text() : input;
      if (!source.trim()) throw new Error('Enter content or choose a file.');
      blocks = format === 'Text' ? [{ text: source }] : htmlBlocks(format === 'Markdown' ? await renderMarkdown(source) : source);
      if (format === 'HTML') note = 'This export uses the document structure and supported embedded images. Stylesheets and scripts are excluded.';
    }
    if (!blocks.length) throw new Error('There was no readable content to export.');
    const heading = title.trim();
    if (heading) blocks.unshift({ type: 'heading', text: heading, size: 30 });
    const pdf = await documentPDF(blocks, { paper, title: heading, landscape: format === 'PPTX' });
    return { ...(note ? { note } : {}), files: [download((file ? basename(file.name) : 'document') + '.pdf', pdf, 'application/pdf')] };
  }, { action: 'Create PDF' });
}
