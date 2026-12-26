import { CURRENCIES, text, field, number, files, choice, color, toggle, tool, download, basename, requireFile, freshField, localDate, todayField } from './schema.js';
import { decimalUnits, fromUnits, readAmounts, sumDecimals, tidyNumber, toDecimal } from '../shared/numbers.js';
import { withFileText } from '../shared/decode.js';
import { fileName } from '../shared/words.js';
import { frontmatterNote } from '../shared/frontmatter.js';
import { loadProblem } from '../shared/loading.js';

// These parts load with the first run that uses them, because every page loads this file.
let beginning, beyond, breather, expandTabs, lineHeight, pdfText, splitLines;
const needPdfText = async () => { ({ beginning, beyond, breather, expandTabs, lineHeight, pdfText, splitLines } = await import('../shared/pdf-text.js')); };
let addLinks, faceName, linksNote, styledFace, styleOf, textStyles, withoutMarks;
let hasRight, isRight, toward;
const needDirections = async () => { ({ hasRight, isRight, toward } = await import('../shared/bidi.js')); };
const needStyles = async () => { ({ addLinks, faceName, linksNote, styledFace, styleOf, textStyles, withoutMarks } = await import('../shared/text-styles.js')); };
let embedPicture, pictureForPDF;
const needPdfImage = async () => { ({ embedPicture, pictureForPDF } = await import('../shared/pdf-image.js')); };
let numberWordLists, roman, wordLeftOut, wordMarker;
const needWordLists = async () => { ({ numberWordLists, roman, wordLeftOut, wordMarker } = await import('../shared/word-lists.js')); };
let csvTable, currencyDigits, documentBlocks, ENTRIES, entryValue, moneyText, moneyUnits, plainMoney, readItemList;
const needInvoice = async () => { ({ csvTable, currencyDigits, documentBlocks, ENTRIES, entryValue, moneyText, moneyUnits, plainMoney, readItemList } = await import('../shared/invoice.js')); };
let readPage, showMarkdown;
const needRender = async () => { ({ readPage, showMarkdown } = await import('../shared/render.js')); };
let openZip;
const needZip = async () => { ({ openZip } = await import('../shared/zip.js')); };

export const tools = {};
// A number for a document. It is a text field, because browsers drop the comma of 8,1 from a number field.
const typedNumber = (id, label, value) => field(id, label, value, 'text', { inputmode: 'decimal' });
const num = (id, label, value, min = 0) => number(id, label, value, { min, step: 'any' });
// `label` is the name of the field.
const nonzero = (value, label) => { if (!value) throw Object.assign(new Error(`Enter a number above 0 for ${label}.`), { label }); return value; };
const percent = value => tidyNumber(value * 100) + '%';
// Values that need a number above 0 are functions. Without it the others are still shown.
const metric = {
  'profit-margin': ['Calculate net profit, margin and markup from cost and selling price.', [['cost', 'Cost', 60], ['price', 'Selling price', 100]], ({ cost, price }) => ({ Profit: price - cost, Margin: () => percent((price - cost) / nonzero(price, 'Selling price')), Markup: () => percent((price - cost) / nonzero(cost, 'Cost')) })],
  'markup-calculator': ['Calculate selling price and margin after a percentage markup.', [['cost', 'Cost', 60], ['rate', 'Markup (%)', 35]], ({ cost, rate }) => ({ Price: cost * (1 + rate / 100), Profit: cost * rate / 100, Margin: percent(rate / (100 + rate)) })],
  'break-even-calculator': ['Calculate the units and revenue needed to cover fixed costs.', [['cost', 'Fixed cost', 1000], ['variable', 'Variable cost per unit', 16], ['price', 'Selling price', 25]], ({ cost, variable, price }) => {
    if (price <= variable) throw new Error('Enter a Selling price above the Variable cost per unit. Otherwise no number of units covers the fixed cost.');
    const { units: [fixed, each, sold], places } = decimalUnits(cost, variable, price), margin = sold - each;
    const units = (fixed + margin - 1n) / margin;
    return { Units: Number(units), Revenue: fromUnits(units * sold, places), 'Per-unit contribution': fromUnits(margin, places) };
  }],
  'revenue-calculator': ['Project sales revenue and net revenue after refunds.', [['price', 'Price per unit', 49], ['count', 'Units sold', 100], ['refund', 'Refund share (%)', 4]], ({ price, count, refund }) => ({ Revenue: price * count, 'After refunds': price * count * (1 - refund / 100) })],
  'commission-calculator': ['Calculate commission from sales and rate.', [['sales', 'Sales', 5000], ['rate', 'Commission (%)', 8], ['base', 'Base pay', 0]], ({ sales, rate, base }) => ({ Commission: sales * rate / 100, 'Total pay': base + sales * rate / 100 })],
  'roi-calculator': ['Measure return on investment from initial and final values.', [['cost', 'Investment', 10000], ['value', 'Final value', 13000]], ({ cost, value }) => ({ Gain: value - cost, ROI: () => percent((value - cost) / nonzero(cost, 'Investment')) })],
  'roas-calculator': ['Measure revenue per unit of advertising spend.', [['sales', 'Attributed revenue', 4500], ['cost', 'Ad spend', 1000]], ({ sales, cost }) => ({ ROAS: () => tidyNumber(sales / nonzero(cost, 'Ad spend')) + '×', 'Revenue less spend': sales - cost })],
  'conversion-rate': ['Measure conversions as a percentage of visits.', [['visits', 'Visits', 5000], ['count', 'Conversions', 125]], ({ visits, count }) => ({ 'Conversion rate': () => percent(count / nonzero(visits, 'Visits')) })],
  'ctr-calculator': ['Calculate clicks as a percentage of impressions.', [['impressions', 'Impressions', 25000], ['clicks', 'Clicks', 874]], ({ impressions, clicks }) => ({ CTR: () => percent(clicks / nonzero(impressions, 'Impressions')) })],
  'cpm-calculator': ['Calculate advertising cost per thousand impressions.', [['impressions', 'Impressions', 25000], ['cost', 'Cost', 150]], ({ impressions, cost }) => ({ CPM: () => cost * 1000 / nonzero(impressions, 'Impressions') })],
  'cpc-calculator': ['Calculate cost per advertising click.', [['clicks', 'Clicks', 700], ['cost', 'Cost', 150]], ({ clicks, cost }) => ({ CPC: () => cost / nonzero(clicks, 'Clicks') })],
  'freelance-rate-calculator': ['Estimate the billable rate needed to cover income and overhead.', [['salary', 'Annual income goal', 72000], ['overhead', 'Annual expenses', 6500], ['billable', 'Annual billable hours', 1300]], ({ salary, overhead, billable }) => ({ 'Minimum hourly rate': () => (salary + overhead) / nonzero(billable, 'Annual billable hours'), 'Annual revenue goal': salary + overhead })],
};
for (const [id, [description, fields, calculate]] of Object.entries(metric)) tools[id] = tool(description, fields.map(params => num(...params)), values => {
  const stats = {}, missing = new Map();
  let refused;
  for (const [key, value] of Object.entries(calculate(values))) {
    try { stats[key] = tidyNumber(typeof value === 'function' ? value() : value); }
    catch (error) { if (!error.label) throw error; refused = error; missing.set(error.label, [...missing.get(error.label) || [], key]); }
  }
  if (refused && !Object.keys(stats).length) throw refused;
  return { stats, ...(missing.size && { note: [...missing].map(([label, keys]) => `Enter a number above 0 for ${label} to see the ${keys.map(key => /^[A-Z]+$/.test(key) ? key : key.toLowerCase()).join(' and ')}.`).join(' ') }) };
}, { auto: true, live: true, action: 'Calculate' });
// `hourly` holds the pay per the chosen period. The id is from the time when only an hourly rate could be entered.
tools['salary-calculator'] = tool('Convert gross pay between hourly, weekly, monthly and annual.', [choice('per', 'Pay is per', ['Hour', 'Week', 'Month', 'Year']), num('hourly', 'Pay', 35), num('hours', 'Weekly hours', 40), num('weeks', 'Paid weeks per year', 52)], ({ per, hourly, hours, weeks }) => {
  const annual = per === 'Month' ? hourly * 12 : per === 'Year' ? hourly : (per === 'Week' ? hourly : hourly * hours) * weeks;
  const weekly = per === 'Week' ? hourly : per === 'Month' || per === 'Year' ? annual / weeks : hourly * hours;
  const pay = { ...(per === 'Week' || per === 'Month' || per === 'Year' ? { Hourly: weekly / hours } : {}), Weekly: weekly, Monthly: annual / 12, Annual: annual };
  // Without hours or weeks there is no pay for one of them. The rest does not need them.
  const missing = [!weeks && !Number.isFinite(pay.Weekly) && 'Paid weeks per year', !hours && 'Hourly' in pay && 'Weekly hours'].filter(Boolean);
  const left = Object.entries(pay).filter(([, value]) => !Number.isFinite(value)).map(([key]) => key.toLowerCase());
  return {
    stats: Object.fromEntries(Object.entries(pay).filter(([, value]) => Number.isFinite(value)).map(([key, value]) => [key, tidyNumber(value)])),
    ...(left.length && { note: `Enter a number above 0 for ${missing.join(' and ')} to see the ${left.join(' and ')} pay.` }),
  };
}, { auto: true, live: true, action: 'Calculate', upgrade: values => ({ per: 'Hour', ...values }) });

const paperSizes = { Letter: [612, 792], A4: [595.28, 841.89], A5: [419.53, 595.28], Legal: [612, 1008] };
const pageSize = ({ paper = 'Letter', landscape = false } = {}) => landscape ? [...paperSizes[paper]].reverse() : paperSizes[paper];
// Where the watermark is on a page of this size. A picture and a text get a part of the page each, the picture above the
// text, because a strong or gray picture would hide the text.
const LOGO = [180, 54];
function watermarkPlaces([width, height], both) {
  const picture = both ? { width: width * .72, height: height * .46, y: height * .47 } : { width: width * .72, height: height * .72, y: height * .14 };
  return { picture: { x: width * .14, ...picture }, text: { x: 18, y: both ? height * .06 : 18, width: width - 36, height: both ? height * .38 : height - 36 } };
}
// Blocks: { text, type?: 'heading' | 'muted' | 'code', size?, indent?, marker? }, { type: 'page' },
// { type: 'image', source, width?, height? } with the size in CSS pixels, and
// { type: 'table', headers, rows, widths? } where a cell is a value or { text, span, align } with align 'right' or 'center'.
// A line whose first letter is Hebrew or Arabic is read from the right and begins there, as in a page with dir="auto". A table
// that begins with such a letter has its first column at the right. `direction` of a block, 'rtl' or 'ltr', settles both.
// Texts can hold formatting: `styles` is the textStyles() of src/shared/text-styles.js that has marked it. `ids` of a block are
// the names that links inside the document use for it.
// `warn` receives a sentence when something could not be printed as entered.
export async function documentPDF(blocks, { paper = 'Letter', title = '', margin = 48, landscape = false, brand = null, styles, warn, signal } = {}) {
  await Promise.all([needPdfText(), needPdfImage(), needDirections(), styles && needStyles()]);
  styles?.connect(blocks);
  const lib = await import('pdf-lib'), { PDFDocument, rgb } = lib;
  const document = await PDFDocument.create();
  const breathe = breather(signal);
  const cell = value => value !== null && typeof value === 'object' ? value : { text: String(value ?? ''), span: 1 };
  const texts = { regular: ['0123456789', brand?.footerText], bold: [brand?.watermarkText], mono: [] };
  const share = (name, list) => {
    if (!styles) { texts[name].push(list); return; }
    for (const text of list.flat(Infinity)) for (const part of styles.split(text || '')) texts[faceName(name, part.style)].push(part.text);
  };
  for (const block of blocks) {
    if (block.type === 'table') { share('bold', block.headers.map(value => cell(value).text)); share('regular', block.rows.map(row => row.map(value => cell(value).text))); }
    else share(block.type === 'heading' ? 'bold' : block.type === 'code' ? 'mono' : 'regular', [block.text]);
    if (block.marker) texts.regular.push(block.marker);
  }
  const used = list => { const all = list.flat(Infinity).filter(Boolean); return all.length ? all : undefined; };
  const type = await pdfText(document, { regular: used(texts.regular), bold: used(texts.bold), mono: used(texts.mono) });
  const links = [], targets = new Map();
  // As a page shows it: the direction of a block goes for each of its lines.
  blocks = blocks.map(block => (block.direction && block.text && (block.direction === 'rtl' || hasRight(block.text)) ? { ...block, text: toward(block.text, block.direction === 'rtl' ? 'right' : 'left') } : block));
  const { regular, bold, mono } = styles ? Object.fromEntries(['regular', 'bold', 'mono'].map(name => [name, styledFace(type, name, styles, lib, (page, target, area) => links.push({ page, target, area }))])) : type;
  const dimensions = pageSize({ paper, landscape });
  const [width, height] = dimensions;
  let page = document.addPage(dimensions);
  let cursor = height - margin;
  if (title) document.setTitle(title);
  const ink = rgb(.13, .18, .15);
  const subdued = rgb(.27, .36, .30);
  const accentRgb = brand?.accent && /^#[0-9a-f]{6}$/i.test(brand.accent) ? rgb(parseInt(brand.accent.slice(1, 3), 16) / 255, parseInt(brand.accent.slice(3, 5), 16) / 255, parseInt(brand.accent.slice(5, 7), 16) / 255) : null;
  const [logoImage, watermarkImage] = await Promise.all([brand?.logo, brand?.watermark].map(image => image ? embedPicture(document, image) : null));
  const watermarkOpacity = Math.min(1, Math.max(0, brand?.watermarkOpacity ?? .08));
  const pageWidth = width - margin * 2;
  // The footer leaves room for the page number, and its lines grow upwards.
  const footerRoom = brand?.footerText ? pageWidth - regular.width('00000', 9) - 9 : 0;
  const footer = brand?.footerText ? regular.fit(brand.footerText, { width: footerRoom, height: height * .25, size: 9, min: 6 }) : null;
  if (brand?.footerText && !footer) throw new Error('The footer text is too long for the bottom of a page. Shorten it.');
  const footerTop = footer ? 32 + (footer.lines.length - 1) * footer.leading + 12 : 0;
  const bottom = Math.max(margin, footerTop + 4);
  const places = watermarkPlaces(dimensions, Boolean(watermarkImage && brand.watermarkText));
  function drawWatermark(target) {
    if (!watermarkOpacity) return;
    if (watermarkImage) {
      const place = places.picture, scaled = watermarkImage.scaleToFit(place.width, place.height);
      target.drawImage(watermarkImage, { x: place.x + (place.width - scaled.width) / 2, y: place.y + (place.height - scaled.height) / 2, ...scaled, opacity: watermarkOpacity });
    }
    if (brand?.watermarkText) {
      bold.drawCentred(target, brand.watermarkText, { ...places.text, size: 54, angle: 35, color: rgb(.5, .53, .5), opacity: watermarkOpacity });
    }
  }
  function drawFooter(target, pageNumber) {
    if (footer) {
      target.drawLine({ start: { x: margin, y: footerTop }, end: { x: width - margin, y: footerTop }, color: rgb(.83, .87, .81), thickness: .5 });
      for (const [i, line] of footer.lines.entries()) regular.draw(target, line, { x: margin, y: 32 + (footer.lines.length - 1 - i) * footer.leading, size: footer.size, color: subdued, room: footerRoom });
    }
    const label = String(pageNumber);
    regular.draw(target, label, { x: width - margin - regular.width(label, 9), y: 32, size: 9, color: subdued });
  }
  // The logo sits at the top right of the first page. Lines beside it are shorter, everything else starts below it.
  let logo = null, unread = 0;
  function advance() { page = document.addPage(dimensions); drawWatermark(page); cursor = height - margin; logo = null; }
  drawWatermark(page);
  if (logoImage) {
    const scaled = logoImage.scaleToFit(...LOGO);
    logo = { left: width - margin - scaled.width, bottom: height - margin - scaled.height + 18 };
    page.drawImage(logoImage, { x: logo.left, y: logo.bottom, ...scaled });
  }
  if (accentRgb) page.drawRectangle({ x: 0, y: height - 6, width, height: 6, color: accentRgb });
  const besideLogo = () => logo && cursor > logo.bottom;
  const passLogo = () => { if (besideLogo()) cursor = Math.min(cursor, logo.bottom - 10); };
  function ensure(required) { if (cursor - required < bottom) advance(); }
  // Where links to the block that begins here lead.
  function arrive({ ids = [] }) { for (const id of ids) if (!targets.has(id)) targets.set(id, { page, y: cursor + 4 }); }
  function drawLine(value, x, size, face, color = ink, room) {
    if (value.trim()) face.draw(page, value, { x, y: cursor - size, size, color, room });
  }

  async function drawTable(block) {
    let { rows, widths: shares } = block, headers = block.headers.map(cell);
    rows = rows.map(row => row.map(cell));
    const fromRight = block.direction ? block.direction === 'rtl' : isRight([headers, ...rows].flat().find(({ text }) => /\p{L}/u.test(text))?.text || '');
    const columns = [headers, ...rows].reduce((most, row) => Math.max(most, row.reduce((sum, { span }) => sum + span, 0)), 0);
    // The widest word of each column decides how narrow it can be. A single huge word is broken instead.
    const widest = pageWidth * .4 / 10;
    const measure = async room => {
      const words = Array(columns).fill(0);
      for (const merged of [false, true]) for (const [index, row] of [headers, ...rows].entries()) {
        let at = 0;
        for (const { text, span } of row) {
          if (span > 1 === merged) {
            const word = Math.min((index ? regular : bold).widestWord(text, 1, 200, room), widest);
            const lacking = word - words.slice(at, at + span).reduce((sum, value) => sum + value, 0);
            if (lacking > 0) for (let i = at; i < at + span; i++) words[i] += lacking / span;
          }
          at += span;
        }
        await breathe();
      }
      return words;
    };
    // Amounts such as 'CHF 1,234.50', joined by no-break spaces, stay on one line if a size of 8 allows it.
    const words = await measure(0), joined = [headers, ...rows].some(row => row.some(({ text }) => /[\u00a0\u2007\u202f]/.test(text))) ? await measure(widest) : words;
    const equal = shares ? shares.map(share => share * pageWidth) : Array(columns).fill(pageWidth / columns);
    const layout = (parts, smallest) => {
      for (let size = 10; size >= smallest; size--) {
        const padding = size > 8 ? 7 : 3;
        const least = parts.map(word => word * size + padding * 2 + .01), spare = pageWidth - least.reduce((sum, value) => sum + value, 0);
        if (least.every((value, i) => value <= equal[i])) return { size, padding, widths: equal };
        if (spare < 0) continue;
        const wish = least.map((value, i) => Math.max(0, equal[i] - value)), total = wish.reduce((sum, value) => sum + value, 0);
        return { size, padding, widths: least.map((value, i) => value + (total ? spare * wish[i] / total : spare / columns)) };
      }
    };
    let { size, padding, widths } = layout(joined, 8) || layout(words, 6) || {};
    if (!widths && columns > 10) {
      // Too many columns for the page: print them in parts, each with the first column in front.
      const least = joined.map(word => word * 8 + 6);
      const pick = (row, wanted) => {
        const starts = [], out = [];
        for (const item of row) for (let i = 0; i < item.span; i++) starts.push(item);
        for (const at of wanted) {
          const item = starts[at];
          if (item && item === starts[at - 1] && out.at(-1)?.item === item) out.at(-1).span++;
          else out.push({ item, text: item?.text ?? '', span: 1, align: item?.align });
        }
        return out;
      };
      for (let from = 1; from < columns;) {
        const wanted = [0];
        for (let used = least[0]; from < columns && (wanted.length === 1 || used + least[from] <= pageWidth); from++) { wanted.push(from); used += least[from]; }
        await drawTable({ direction: fromRight ? 'rtl' : 'ltr', headers: pick(headers, wanted), rows: rows.map(row => pick(row, wanted)) });
      }
      return;
    }
    if (!widths) { size = 6; padding = 3; const sum = words.reduce((total, word) => total + word + 1, 0); widths = words.map(word => (word + 1) / sum * pageWidth); }
    const leading = size * 1.3;
    const lay = (row, face) => {
      let at = 0;
      return row.map(({ text, span, align }) => {
        const left = widths.slice(0, at).reduce((sum, value) => sum + value, 0), room = widths.slice(at, at + span).reduce((sum, value) => sum + value, 0);
        at += span;
        return { x: margin + (fromRight ? pageWidth - left - room : left) + padding, room: room - padding * 2, align, lines: face.wrap(text, room - padding * 2, size) };
      });
    };
    const tint = accentRgb ? rgb(.85 + .15 * accentRgb.red, .85 + .15 * accentRgb.green, .85 + .15 * accentRgb.blue) : rgb(.91, .94, .88);
    const heading = lay(headers, bold), headingLines = Math.max(1, ...heading.map(({ lines }) => lines.length)), headingHeight = headingLines * leading + 12;
    const drawCells = (cells, i, face) => {
      for (const { x, room, align, lines } of cells) {
        const line = align ? (lines[i] || '').trim() : lines[i] || '';
        // Amounts stand where the words of a table from the right begin.
        if (align === 'right' || align === 'center' || !align && fromRight && !/\p{L}/u.test(line)) drawLine(line, x + Math.max(0, room - face.width(line, size)) / (align === 'center' ? 2 : 1), size, face);
        else drawLine(line, x, size, face, ink, align ? undefined : room);
      }
    };
    const drawHeader = () => {
      page.drawRectangle({ x: margin, y: cursor - headingHeight, width: pageWidth, height: headingHeight, color: tint });
      const top = cursor;
      cursor -= 5;
      for (let i = 0; i < headingLines; i++) { drawCells(heading, i, bold); cursor -= leading; }
      cursor = top - headingHeight - 3;
    };
    // A first row that fills much of the page is content, not a header to repeat.
    const repeat = headingHeight < (height - margin - bottom) / 4;
    const next = () => { advance(); if (repeat) drawHeader(); };
    const drawRow = async (cells, face) => {
      const count = Math.max(1, ...cells.map(({ lines }) => lines.length)), needed = count * leading + 9, free = height - margin - bottom - (repeat ? headingHeight + 3 : 0);
      if (cursor - needed < bottom && (needed <= free || cursor - leading * 2 < bottom)) next();
      for (let i = 0; i < count; i++) {
        if (cursor - leading < bottom) next();
        drawCells(cells, i, face);
        cursor -= leading;
        await breathe();
      }
      cursor -= 8;
      page.drawLine({ start: { x: margin, y: cursor + 2 }, end: { x: width - margin, y: cursor + 2 }, color: rgb(.83, .87, .81), thickness: .5 });
    };
    passLogo();
    ensure(repeat ? headingHeight + 35 : 60);
    arrive(block);
    if (repeat) drawHeader(); else await drawRow(heading, bold);
    for (const row of rows) await drawRow(lay(row, regular), regular);
    cursor -= 8;
  }

  // Neighbouring paragraphs with tabs share their columns.
  const stops = new Map(), tabbed = block => block?.tabs && !block.type && block.text.includes('\t');
  for (let i = 0; i < blocks.length; i++) {
    const group = [];
    while (tabbed(blocks[i]) && (blocks[i].indent || 0) === (blocks[i - group.length].indent || 0)) group.push(blocks[i++]);
    if (!group.length) continue;
    const shared = regular.stops(group.flatMap(block => splitLines(block.text)), pageWidth - (group[0].indent || 0), 11);
    for (const block of group) stops.set(block, shared);
    i--;
    await breathe();
  }
  for (const block of blocks) {
    if (block.type === 'page') { advance(); continue; }
    if (block.type === 'image') {
      let picture, embedded;
      try {
        picture = await pictureForPDF(await (await fetch(block.source)).blob());
        embedded = await embedPicture(document, picture);
      } catch (error) { if (loadProblem(error)) throw error; unread++; arrive(block); continue; }
      const natural = [picture.width || embedded.width, picture.height || embedded.height];
      const wide = block.width || (block.height ? block.height * natural[0] / natural[1] : natural[0]);
      const tall = block.height || wide * natural[1] / natural[0];
      // 96 CSS pixels are 72 points. Large pictures are reduced to the page, small ones keep their size.
      const scale = Math.min(.75, pageWidth / wide, (height - margin - bottom) * .7 / tall);
      passLogo();
      ensure(tall * scale + 15);
      arrive(block);
      page.drawImage(embedded, { x: margin, y: cursor - tall * scale, width: wide * scale, height: tall * scale });
      cursor -= tall * scale + 12;
      continue;
    }
    if (block.type === 'table') { await drawTable(block); continue; }
    const heading = block.type === 'heading', code = block.type === 'code', face = heading ? bold : code ? mono : regular;
    const indent = Math.min(block.indent || 0, pageWidth / 2), left = margin + indent, text = block.text || '';
    let size = block.size || (heading ? 19 : 11);
    if (code) {
      passLogo();
      // Shrink fixed-width text so that its longest line stays on one line, if it stays readable.
      const longest = splitLines(styles ? withoutMarks(text) : text).reduce((most, line) => {
        const shown = expandTabs(line).trimEnd();
        // Letters without a fixed width can take more than one column.
        return Math.max(most, shown.length, beyond.test(shown) && shown.length < 2000 ? mono.width(shown) / .6 : 0);
      }, 0);
      const fitting = (pageWidth - indent) / (longest * .6 + .01);
      size = fitting >= 7 ? Math.min(10, fitting) : 9;
    }
    const start = beginning(text, 600), word = face.widestWord(start, size);
    if (heading && word > pageWidth - indent) size = Math.max(size * .6, size * (pageWidth - indent) / word);
    if (besideLogo() && face.widestWord(start, size) > logo.left - 12 - left) passLogo();
    const color = block.type === 'muted' ? subdued : heading && accentRgb ? accentRgb : ink;
    const leading = lineHeight(size);
    const room = () => (besideLogo() ? logo.left - 12 : width - margin) - left;
    let marker = block.marker, first = true;
    // What is read from the right has its indentation and its number there.
    const place = (line, x) => {
      const right = isRight(line), begin = right ? margin : left;
      if (marker) drawLine(right ? toward(marker, 'right') : marker, right ? begin + room() + 6 : left - 6 - regular.width(marker, size), size, regular, color);
      marker = '';
      drawLine(line, right && x ? begin + room() - x - face.width(line, size) : begin + x, size, face, color, x ? undefined : room());
    };
    for (const line of block.tabs && !code && text.includes('\t') ? face.tabbed(text, room, size, stops.get(block)) : face.lines(text, room, size)) {
      ensure(leading);
      if (first) { arrive(block); first = false; }
      const own = typeof line === 'string' ? [{ x: 0, text: line }] : line;
      if (own.length) for (const part of own) place(part.text, part.x); else place('', 0);
      cursor -= leading;
      await breathe();
    }
    cursor -= heading ? 13 : 6;
  }
  if (links.length) addLinks(document, links, targets, lib);
  for (const [i, target] of document.getPages().entries()) { drawFooter(target, i + 1); await breathe(); }
  const notes = [type.note(), unread && `${unread === 1 ? '1 picture is' : unread + ' pictures are'} left out, because this browser cannot read ${unread === 1 ? 'it' : 'them'}.`].filter(Boolean);
  if (notes.length) warn?.(notes.join(' '));
  return document.save();
}
export const brandFields = [
  text('headerText', 'Header text (shown under the title)'),
  files('image/*,.png,.jpg,.jpeg,.webp', false, 'Header logo image (optional)', 'logoImage'),
  files('image/*,.png,.jpg,.jpeg,.webp', false, 'Watermark image (optional)', 'watermarkImage'),
  field('watermarkText', 'Watermark text (optional)'),
  typedNumber('watermarkOpacity', 'Watermark opacity (%)', '10'), // empty: as strong as the PDF decides
  field('footerText', 'Footer text (every page)'),
  color('accent', 'Accent color', '#2f5d3a'),
];
// `page` is { paper, landscape } of the document, because pictures get the size that they need there. brandPicture() makes one
// of them, which brandFrom() also takes instead of a file.
export const brandPicture = async (file, part, { both = false, ...page } = {}) => {
  await needPdfImage();
  const { width, height } = watermarkPlaces(pageSize(page), both).picture;
  return part === 'logo' ? pictureForPDF(file, 'The header logo', { room: LOGO }) : pictureForPDF(file, 'The watermark image', { room: [width, height] });
};
export async function brandFrom(values, page = {}) {
  await needInvoice();
  const watermarkText = (values.watermarkText || '').trim(), marked = Boolean(watermarkText || values.watermarkImage?.[0]);
  const opacity = marked ? entryValue(values.watermarkOpacity, ENTRIES.watermarkOpacity) : '';
  const image = async (list, part) => list?.[0] ? list[0].data ? list[0] : brandPicture(list[0], part, { ...page, both: Boolean(watermarkText) }) : null;
  return {
    logo: await image(values.logoImage, 'logo'),
    watermark: await image(values.watermarkImage, 'watermark'),
    watermarkText,
    // Undefined leaves the strength to the PDF. 0 hides the watermark.
    watermarkOpacity: opacity === '' ? undefined : Number(opacity) / 100,
    footerText: (values.footerText || '').trim(),
    accent: values.accent || '',
  };
}
const docTypes = {
  'invoice-generator': 'Invoice', 'receipt-generator': 'Receipt', 'quote-generator': 'Quote', 'bill-generator': 'Bill',
  'expense-report': 'Expense report', 'packing-slip': 'Packing slip', 'purchase-order': 'Purchase order',
  'proforma-invoice': 'Pro forma invoice', 'credit-note': 'Credit note',
};
for (const [id, title] of Object.entries(docTypes)) {
  const priced = id !== 'packing-slip';
  tools[id] = tool(`Prepare a printable ${title.toLowerCase()} with line items and optional notes.`, [
    field('docTitle', 'Document title (blank for ' + title + ')'),
    field('identifier', 'Document number', '001'), todayField('date', 'Date'),
    text('sender', 'From'), text('recipient', 'To'), text('items', priced ? 'Items CSV (description, quantity, unit price)' : 'Items CSV (description, quantity)', priced ? 'Example item,1,25.00' : 'Example item,1'),
    ...(priced ? [choice('currency', 'Currency', CURRENCIES), typedNumber('tax', 'Tax (%)', '0'), typedNumber('discount', 'Discount (%)', '0')] : []),
    text('notes', 'Notes or payment terms'),
    ...brandFields,
  ], async ({ docTitle, identifier, date, sender, recipient, items, currency = 'USD', tax: typedTax = 0, discount: typedDiscount = 0, notes, headerText = '', logoImage, watermarkImage, watermarkText, watermarkOpacity, footerText, accent }, { signal } = {}) => {
    await needInvoice();
    const tax = entryValue(typedTax, ENTRIES.tax), discount = entryValue(typedDiscount, ENTRIES.discount);
    const rows = await readItemList(items, priced), name = (docTitle || '').trim() || title;
    const { blocks, totals } = documentBlocks({ title: name, number: [identifier && '#' + identifier, date].filter(Boolean).join(' · '), headerText, sender, recipient, notes, items: rows, priced, currency, discount, tax });
    let note;
    const pdf = await documentPDF(blocks, { title: name, brand: await brandFrom({ logoImage, watermarkImage, watermarkText, watermarkOpacity, footerText, accent }), warn: message => { note = message; }, signal });
    return { ...(note ? { note } : {}), stats: { Items: rows.length, ...(priced ? { Total: moneyText(totals.total, currency) } : {}) }, files: [download(id + '.pdf', pdf, 'application/pdf')] };
  }, { action: 'Create PDF' });
}
tools['late-fee-calculator'] = tool('Estimate late fees and interest on an overdue invoice.', [num('amount', 'Invoice amount', 1200), num('days', 'Days overdue', 45), num('rate', 'Annual rate (%)', 8), num('grace', 'Grace days', 0), choice('mode', 'Accrual', ['Simple', 'Daily compounding']), choice('currency', 'Currency', CURRENCIES)], async ({ amount, days, rate, grace, mode, currency = 'USD' }) => {
  await needInvoice();
  const overdue = Math.max(0, tidyNumber(days - grace));
  const compounded = tidyNumber(amount * ((1 + rate / 36500) ** overdue - 1));
  if (!Number.isFinite(compounded)) throw new Error('The fee is too large to calculate. Check the rate and the days.');
  const fee = mode === 'Daily compounding' ? moneyUnits(currency, [compounded]) : moneyUnits(currency, [amount, overdue, rate], 36500n), places = currencyDigits(currency);
  return { stats: { 'Days charged': overdue, 'Late fee': fromUnits(fee, places), Total: fromUnits(moneyUnits(currency, [amount]) + fee, places), 'Fee text': `${moneyText(fee, currency)} at ${rate}% per year` } };
});
tools['recurring-invoice-pack'] = tool('Generate a run of monthly invoices as PDFs in a ZIP.', [field('docTitle', 'Document title (blank for Invoice)'), text('sender', 'From'), text('recipient', 'Bill to', 'Example client'), text('description', 'Monthly service', 'Hosting and maintenance'), typedNumber('amount', 'Monthly amount', '150'), typedNumber('tax', 'Tax (%)', '0'), freshField('startMonth', 'Start month (YYYY-MM)', () => localDate().slice(0, 7)), typedNumber('count', 'Invoices to generate', '6'), choice('currency', 'Currency', CURRENCIES), field('prefix', 'Invoice prefix', 'INV'), ...brandFields], async ({ docTitle, sender, recipient, description, amount: typedAmount, tax: typedTax, startMonth, count: typedCount, currency, prefix, headerText = '', logoImage, watermarkImage, watermarkText, watermarkOpacity, footerText, accent }, { signal } = {}) => {
  await needInvoice();
  const amount = entryValue(typedAmount, { label: 'Monthly amount', amount: true }), tax = entryValue(typedTax, ENTRIES.tax);
  const count = Number(entryValue(typedCount, { label: 'Invoices to generate', min: 1, max: 1200, whole: true }));
  const [, startYear, startMo] = /^\s*(\d{4})-(0?[1-9]|1[0-2])(?:-\d{1,2})?\s*$/.exec(startMonth) || [];
  if (!startYear) throw new Error('Start month must look like 2026-01.');
  const brand = await brandFrom({ logoImage, watermarkImage, watermarkText, watermarkOpacity, footerText, accent });
  const title = (docTitle || '').trim() || 'Invoice';
  const items = [];
  let packTotal = 0n, note;
  for (let index = 0; index < count; index++) {
    const label = localDate(new Date(startYear, startMo - 1 + index, 1)).slice(0, 7), name = `${prefix}-${label}`;
    const { blocks, totals } = documentBlocks({ title, number: `${name} · ${label}-01`, headerText, sender, recipient, items: [{ description, quantity: 1, price: amount }], currency, tax });
    const pdf = await documentPDF(blocks, { title: name, brand, warn: message => { note = message; }, signal });
    items.push({ name: fileName(name + '.pdf'), blob: new Blob([pdf], { type: 'application/pdf' }) });
    packTotal += totals.total;
  }
  const { packageFiles } = await import('./files.js');
  return { ...(note ? { note } : {}), stats: { Invoices: items.length, 'Pack total': moneyText(packTotal, currency) }, files: [await packageFiles(items, 'invoices')] };
});
const shownRow = ({ line, cells }) => `Line ${line}: ${cells.join(', ')}`;
tools['bank-statement-normalizer'] = tool('Bring a bank CSV export into date, description, amount and balance columns, with money out negative.', [
  text('input', 'Bank CSV export', 'Date,Description,Amount,Balance\n2026-01-01,Opening balance,1000.00,1000.00\n2026-01-02,Coffee,-4.50,995.50'),
  field('dateCol', 'Date column', 'Date'), field('descCol', 'Description column', 'Description'),
  toggle('debitCredit', 'Separate debit and credit columns'),
  field('amountCol', 'Amount column, or the debit column if they are separate', 'Amount'), field('creditCol', 'Credit column, if they are separate', 'Credit'),
  field('balanceCol', 'Balance column (optional)'),
  choice('decimal', 'Decimal separator', [['', 'Detect from the amounts'], ['.', 'Point, as in 1,234.56'], [',', 'Comma, as in 1.234,56']]),
], async ({ input, dateCol, descCol, amountCol, creditCol = 'Credit', balanceCol, debitCredit, decimal = '' }) => {
  await needInvoice();
  const { headers, rows, column, delimiter } = await csvTable(input);
  if (!rows.length) throw new Error('No data rows were found.');
  const wanted = [[dateCol, 'date'], [descCol, 'description'], [amountCol, debitCredit ? 'debit' : 'amount'], ...(debitCredit ? [[creditCol, 'credit']] : []), ...((balanceCol || '').trim() ? [[balanceCol, 'balance']] : [])];
  const missing = wanted.filter(([name]) => column(name) < 0);
  if (missing.length) throw new Error(`${missing.map(([name, use]) => (name || '').trim() ? `There is no column "${name}" for the ${use}.` : `Enter the name of the ${use} column.`).join(' ')} Found: ${headers.join(', ')}`);
  const at = Object.fromEntries(wanted.map(([name, use]) => [use, column(name)]));
  if (debitCredit && at.debit === at.credit) throw new Error('Choose two different columns for debit and credit.');
  // Rows that a comma without quotes or a stray quotation mark has moved are not read, and their cells do not count as examples either.
  const kinds = ['amount', 'debit', 'credit', 'balance'].filter(kind => kind in at);
  const all = readAmounts(kinds.flatMap(kind => rows.map(row => row.extra || row.fault ? '' : row.cells[at[kind]])), { decimal, usual: delimiter === ';' ? ',' : '' });
  const read = Object.fromEntries(kinds.map((kind, i) => [kind, all.slice(i * rows.length, (i + 1) * rows.length)]));
  // Some banks write a minus sign in front of every debit. If they do, it does not mean a refund.
  const signedDebits = debitCredit && read.debit.every(({ value, mark }) => !value || mark || value === '0' || value.startsWith('-'));
  const negate = value => value === '0' ? value : value.startsWith('-') ? value.slice(1) : '-' + value;
  const skipped = [];
  const amounts = rows.map((row, i) => {
    const leave = reason => { skipped.push({ input: shownRow(row), reason }); return null; };
    if (row.fault) { leave(row.fault[0].toUpperCase() + row.fault.slice(1)); return {}; }
    if (row.extra) { leave(`It has more cells than the header. Put quotes around a cell that contains the separator "${delimiter}".`); return {}; }
    const problem = kinds.map(kind => ({ kind, typed: row.cells[at[kind]], ...read[kind][i] })).find(cell => cell.problem && cell.problem !== 'empty');
    let amount = null;
    if (problem && problem.kind !== 'balance') leave(problem.problem === 'unclear' ? `${problem.typed} can be read in two ways. Choose the decimal separator.` : `${problem.typed} is not an amount.`);
    else if (debitCredit) {
      const debit = read.debit[i], credit = read.credit[i];
      if (!debit.value && !credit.value) leave('It has no amount.');
      else {
        amount = sumDecimals([debit.value ? debit.mark || signedDebits ? debit.value : negate(debit.value) : 0, credit.value || 0]);
      }
    } else if (!read.amount[i].value) leave('It has no amount.');
    else amount = sumDecimals([read.amount[i].value]);
    if (problem?.kind === 'balance') leave(problem.problem === 'unclear' ? `The balance ${problem.typed} can be read in two ways. Choose the decimal separator.` : `The balance ${problem.typed} is not an amount.`);
    return { amount, balance: read.balance?.[i].value };
  });
  const out = rows.map(({ cells }, i) => [cells[at.date] ?? '', cells[at.description] ?? '', amounts[i].amount ? fromUnits(amounts[i].amount.units, amounts[i].amount.places) : '', amounts[i].balance ?? '']);
  const sum = wantedSign => {
    const { units, places } = sumDecimals(out.map(row => row[2]).filter(value => Math.sign(value) === wantedSign));
    return fromUnits(units, places);
  };
  const { default: Papa } = await import('papaparse'), names = ['date', 'description', 'amount', 'balance'];
  return {
    ...(skipped.length ? { note: 'The amounts that could not be read are empty in the table and not in the totals.', skipped } : {}),
    stats: { Rows: out.length, Credits: sum(1), Debits: sum(-1) }, table: { headers: names, rows: out }, files: [download('statement-normalized.csv', Papa.unparse([names, ...out]), 'text/csv')],
  };
}, {
  // Version 1.1.0 read the credits from the balance column when the columns were separate, and gave no balance then.
  upgrade: values => values.debitCredit && !('creditCol' in values) && values.balanceCol && !/balance|saldo/i.test(values.balanceCol) ? { ...values, creditCol: values.balanceCol, balanceCol: '' } : values,
});
tools['billable-report'] = tool('Summarize billable time by client from a Client,Date,Hours,Rate CSV.', [text('input', 'Billable CSV', 'Client,Date,Hours,Rate\nAda,2026-01-05,2,80\nAda,2026-01-06,1.5,80\nLin,2026-01-05,3,65'), choice('currency', 'Currency', CURRENCIES)], async ({ input, currency }) => {
  await needInvoice();
  const { headers, rows, column, delimiter } = await csvTable(input);
  const [client, hours, rate] = ['Client', 'Hours', 'Rate'].map(name => {
    if (column(name) < 0) throw new Error(`There is no ${name} column. Expected a CSV with the columns Client, Date, Hours, Rate. Found: ${headers.join(', ') || 'nothing'}`);
    return column(name);
  });
  if (!rows.length) throw new Error('No data rows were found.');
  const usual = delimiter === ';' ? ',' : '';
  const read = { hours: readAmounts(rows.map(row => row.cells[hours]), { plain: true, usual }), rate: readAmounts(rows.map(row => row.cells[rate]), { usual }) };
  const problems = rows.flatMap((row, i) => row.fault ? [`Line ${row.line}: ${row.fault}`] : row.extra ? [`Line ${row.line} has more cells than the header. Put quotes around a cell that contains the separator "${delimiter}".`]
    : [['hours', hours], ['rate', rate]].filter(([kind]) => read[kind][i].problem).map(([kind, at]) => read[kind][i].problem === 'empty' ? `Line ${row.line} has no ${kind}.`
      : read[kind][i].problem === 'unclear' ? `Line ${row.line}: the ${kind} "${row.cells[at]}" can be read in two ways. Write it without a separator between thousands.`
        : `Line ${row.line}: "${row.cells[at]}" is not a number for the ${kind}.`));
  if (problems.length) throw new Error(problems.slice(0, 5).join(' ') + (problems.length > 5 ? ` ${problems.length - 5} more cannot be read.` : ''));
  const byClient = new Map();
  for (const [i, row] of rows.entries()) {
    const name = row.cells[client]?.trim() || '—';
    if (!byClient.has(name)) byClient.set(name, []);
    byClient.get(name).push(i);
  }
  // The exact sum of a client's rows, rounded once. The total adds up the rounded amounts, as they are shown.
  const summary = [...byClient].map(([name, own]) => {
    const worked = sumDecimals(own.map(i => read.hours[i].value));
    const exact = sumDecimals(own.map(i => { const { units: [time, rate], places } = decimalUnits(read.hours[i].value, read.rate[i].value); return toDecimal(time * rate, places * 2); }));
    return { name, entries: own.length, hours: fromUnits(worked.units, worked.places), amount: moneyUnits(currency, [toDecimal(exact.units, exact.places)]) };
  }).sort((a, b) => a.amount < b.amount ? 1 : a.amount > b.amount ? -1 : 0);
  const { default: Papa } = await import('papaparse'), names = ['Client', 'Entries', 'Hours', 'Amount'];
  const csv = Papa.unparse([names, ...summary.map(row => [row.name, row.entries, row.hours, plainMoney(row.amount, currency)])], { newline: '\n' }) + '\n';
  return {
    stats: { Clients: summary.length, 'Total billable': moneyText(summary.reduce((sum, row) => sum + row.amount, 0n), currency) },
    table: { headers: names, rows: summary.map(row => [row.name, row.entries, row.hours, moneyText(row.amount, currency)]) }, files: [download('billable-summary.csv', csv, 'text/csv')],
  };
});
tools['address-labels'] = tool('Lay out address blocks on a printable label sheet (3 x 10 per Letter page).', [text('input', 'Addresses, blocks separated by blank lines', 'Ada Lovelace\n12 Analytical Way\nLondon\n\nLin Tech\nPO Box 4\nOslo'), field('footerText', 'Footer text (optional)')], async ({ input, footerText }, { signal } = {}) => {
  await needPdfText();
  const { PDFDocument, rgb } = await import('pdf-lib');
  const addresses = splitLines(input).map(line => line.trim()).join('\n').split(/\n{2,}/).map(block => block.trim()).filter(Boolean);
  if (!addresses.length) throw new Error('Enter at least one address block.');
  const doc = await PDFDocument.create(), breathe = breather(signal);
  const type = await pdfText(doc, { regular: [addresses, footerText] });
  const { regular } = type;
  const pageWidth = 612, pageHeight = 792, marginX = 36, marginTop = 36, perPage = 30;
  const labelW = (pageWidth - marginX * 2) / 3;
  const labelH = 72;
  for (const [index, address] of addresses.entries()) {
    if (index % perPage === 0) doc.addPage([pageWidth, pageHeight]);
    const page = doc.getPage(Math.floor(index / perPage));
    const col = index % 3, row = Math.floor((index % perPage) / 3);
    const x = marginX + col * labelW + 10;
    const box = { width: labelW - 20, height: labelH - 14, size: 10 };
    const fitted = regular.fit(address, { ...box, min: 8 }) || regular.fit(address, { ...box, min: 6, leading: 1.15 });
    if (!fitted) throw new Error(`Address ${index + 1}, "${beginning(address.split('\n')[0], 60)}", does not fit on a label. Shorten it or use fewer lines.`);
    const top = pageHeight - marginTop - row * labelH - 8 - fitted.size;
    for (const [i, line] of fitted.lines.entries()) regular.draw(page, line, { x, y: top - i * fitted.leading, size: fitted.size, color: rgb(0, 0, 0), room: box.width });
    await breathe();
  }
  if (footerText?.trim()) {
    const footer = regular.fit(footerText.trim(), { width: pageWidth - marginX * 2, height: 24, size: 9, min: 6 });
    if (!footer) throw new Error('The footer text is too long for the bottom of a page. Shorten it.');
    for (const page of doc.getPages()) for (const [i, line] of footer.lines.entries()) regular.draw(page, line, { x: marginX, y: 20 - i * footer.leading + (footer.lines.length > 1 ? 6 : 0), size: footer.size, color: rgb(0.4, 0.45, 0.4), room: pageWidth - marginX * 2 });
  }
  return { ...(type.note() ? { note: type.note() } : {}), stats: { Labels: addresses.length, Pages: Math.ceil(addresses.length / perPage) }, files: [download('labels.pdf', await doc.save(), 'application/pdf')] };
});

tools['invoice-hours'] = tool('Turn billable hours, an hourly rate and tax into a downloadable invoice.', [
  field('docTitle', 'Document title (blank for Invoice)'),
  field('identifier', 'Invoice number', '001'), todayField('date', 'Date'),
  text('sender', 'From'), text('recipient', 'Bill to'), field('description', 'Service', 'Billable work'),
  typedNumber('hours', 'Hours', '25'), typedNumber('rate', 'Hourly rate', '80'), typedNumber('tax', 'Tax (%)', '0'),
  choice('currency', 'Currency', CURRENCIES), text('notes', 'Notes or payment terms'),
  ...brandFields,
], async ({ description, hours, rate, ...values }, context) => {
  const { default: Papa } = await import('papaparse');
  await needInvoice();
  const items = Papa.unparse([[description, entryValue(hours, { label: 'Hours', quantity: true }), entryValue(rate, { label: 'Hourly rate', amount: true })]]);
  const invoice = await tools['invoice-generator'].run({ ...values, discount: 0, items }, context);
  invoice.files[0].name = 'timesheet-invoice.pdf';
  return invoice;
}, { action: 'Create PDF' });

// Elements that start a new line in a page, and elements inside a line that stand apart from the words next to them.
const blockTags = new Set('ADDRESS ARTICLE ASIDE AUDIO BLOCKQUOTE BODY CANVAS CAPTION CENTER DD DETAILS DIALOG DIR DIV DL DT FIELDSET FIGCAPTION FIGURE FOOTER FOREIGNOBJECT FORM H1 H2 H3 H4 H5 H6 HEADER HGROUP HR LEGEND LI LISTING MAIN MARQUEE MENU NAV NOSCRIPT OL OPTGROUP OPTION P PLAINTEXT PRE SEARCH SECTION SUMMARY TABLE TBODY TD TEXT TEXTAREA TFOOT TH THEAD TR UL VIDEO XMP'.split(' '));
const boxTags = new Set('BUTTON DESC EMBED IFRAME IMG INPUT METER OBJECT PROGRESS RT SELECT TITLE'.split(' '));
const preTags = ['PRE', 'LISTING', 'PLAINTEXT', 'XMP'];
const startsLine = (node, tag) => blockTags.has(tag) || /^(?:block|flex|flow-root|grid|list-item|table(?!-c))/.test(node.style?.display);
// Pages show no gap between links, labels and other elements without an edge, so in a sentence, heading or cell they can be
// parts of one word. Directly in one of these elements, without text beside them, they are the entries of a row.
const rowTags = new Set('ADDRESS ARTICLE ASIDE BODY DIV FIELDSET FOOTER FORM HEADER MAIN NAV SECTION'.split(' '));
function outsideText(node) {
  while (node.parentNode?.nodeType === 1 && !startsLine(node, node.nodeName.toUpperCase())) node = node.parentNode;
  return rowTags.has(node.nodeName.toUpperCase());
}
const knownRows = new WeakMap();
function isRow(parent) {
  if (!knownRows.has(parent)) knownRows.set(parent, outsideText(parent) && ![...parent.childNodes].some(child => child.nodeType === 3 && child.data.trim()));
  return knownRows.get(parent);
}
function standsApart(node, tag) {
  const parent = node.parentNode, { display = '', width, minWidth } = node.style || {}, around = parent.style;
  if (boxTags.has(tag) || display === 'table-cell' || /^inline-/.test(display) && /[1-9]/.test(width + minWidth) || parent.nodeName.toUpperCase() === 'MFRAC') return true;
  if (/grid/.test(around?.display)) return true;
  if (/flex/.test(around?.display) && (/column/.test(around.flexDirection) || /space/.test(around.justifyContent) || /[1-9]/.test(around.columnGap) || outsideText(parent))) return true;
  return (tag === 'LABEL' || tag.includes('-') || tag === 'A' && node.previousSibling?.nodeName === 'A') && isRow(parent);
}
function letters(value) { let out = ''; for (; value > 0; value = Math.floor((value - 1) / 26)) out = String.fromCharCode(97 + (value - 1) % 26) + out; return out; }
const listStyles = { a: letters, i: count => roman(count), A: count => letters(count).toUpperCase(), I: count => roman(count).toUpperCase(), 0: count => String(count).padStart(2, '0') };
// The type attribute, or else the letter that stands for a CSS list style.
function listStyle(node) {
  const style = node.style?.listStyleType;
  return { 'lower-alpha': 'a', 'lower-latin': 'a', 'upper-alpha': 'A', 'upper-latin': 'A', 'lower-roman': 'i', 'upper-roman': 'I', 'decimal-leading-zero': '0', decimal: '1', none: 'none', disc: '•', circle: '•', square: '•' }[style]
    || node.getAttribute('type');
}
// The marker of an item from a Word file, without those of the lists inside it.
const wordLabel = item => [...item.childNodes].filter(node => !/^[OU]L$/.test(node.nodeName)).map(node => node.textContent).join('').match(wordMarker);
// What the page itself does not show. Rules in stylesheets are not read.
const isHidden = node => node.hasAttribute('hidden') && node.getAttribute('hidden').toLowerCase() !== 'until-found' || node.style?.display === 'none' || node.tagName === 'DIALOG' && !node.hasAttribute('open')
  || node.tagName === 'NOSCRIPT' || node.style?.visibility === 'collapse' && /^T(?:R|BODY|HEAD|FOOT)$/.test(node.tagName);
const holdsMore = node => /\S/.test(node.textContent) || [...node.querySelectorAll('img')].some(picture => !isHidden(picture));
// Elements with "visibility: hidden" keep their place, so a table keeps its columns and a list its numbers, but everything
// in them goes, except for parts that are visible again. `left` counts them.
function blankInvisible(body, left) {
  const done = new Set(), blank = node => {
    done.add(node);
    if (/^(?:IMG|INPUT|TEXTAREA)$/.test(node.tagName)) { node.remove(); return node.tagName !== 'INPUT'; }
    if (node.tagName === 'LI') node.style.listStyleType = 'none';
    let gone = false;
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 3) { gone ||= /\S/.test(child.data); child.data = child.data && ' '; }
      else if (child.nodeType === 1 && child.style?.visibility !== 'visible' && !isHidden(child)) gone = blank(child) || gone;
    }
    return gone;
  };
  for (const node of body.querySelectorAll('[style*="visibility" i]')) {
    if (done.has(node) || !/^(?:hidden|collapse)$/.test(node.style?.visibility)) continue;
    let outer = node;
    while (outer && !isHidden(outer)) outer = outer.parentElement;
    if (!outer && blank(node)) left.hidden++;
  }
  return body;
}
// Every item of a list with its marker, and how far to indent them. `word` is set for lists from a Word file.
function listMarkers(list, word) {
  const items = [...list.children].filter(item => item.tagName === 'LI' && !isHidden(item));
  const reversed = list.hasAttribute('reversed'), first = parseInt(list.getAttribute('start'), 10), usual = listStyle(list) || (list.tagName === 'OL' ? '1' : '•');
  let count = Number.isNaN(first) ? reversed ? items.length : 1 : first;
  let longest = 0;
  const markers = new Map(items.map(item => {
    const label = word && wordLabel(item);
    if (label) { longest = Math.max(longest, label[1]); return [item, label[2]]; }
    // mammoth wraps an inner list without an item above it into an empty item.
    if (word && /^[OU]L$/.test(item.firstChild?.nodeName)) return [item, ''];
    const own = parseInt(item.getAttribute('value'), 10), style = listStyle(item) || usual;
    if (!Number.isNaN(own)) count = own;
    const number = listStyles[style] && count > 0 && count < 4000 ? listStyles[style](count) : String(count);
    count += reversed ? -1 : 1;
    return [item, style === 'none' ? '' : style === '1' || listStyles[style] || list.tagName === 'OL' && style !== '•' ? number + '.' : '•'];
  }));
  for (const marker of markers.values()) longest = Math.max(longest, marker.length);
  return { markers, indent: markerRoom(longest) };
}
const markerRoom = length => Math.max(18, length * 6.5 + 8);
// Width or height of a picture in CSS pixels, as given in the page.
function pictureSize(node, name) {
  const value = node.style?.[name] || node.getAttribute(name) || '';
  return /^\s*(?:\d+(?:\.\d+)?|\.\d+)\s*(?!\s)(px)?\s*$/i.test(value) ? parseFloat(value) || undefined : undefined;
}
// 'right', 'center', 'left' for a text that would begin at the right, or undefined: the text alignment of the cell, of the only paragraph in it, or of what it stands in.
function cellAlign(cell, direction) {
  const inside = cell.children.length === 1 && cell.textContent.trim() === cell.firstElementChild.textContent.trim() ? cell.firstElementChild : null;
  const row = cell.parentNode, places = [...(inside ? [inside] : []), cell, row, row.parentNode];
  const own = node => node.style?.textAlign || node.getAttribute('align') || '';
  // The align attribute of a table places the table itself.
  const align = (places.map(own).find(Boolean) || cell.closest('table')?.style.textAlign || '').toLowerCase();
  if (align === 'left' || align === 'end' && direction === 'rtl') return direction === 'rtl' || hasRight(cell.textContent) ? 'left' : undefined;
  return align === 'right' || align === 'end' ? 'right' : align === 'center' ? 'center' : undefined;
}
// A table with its merged cells: every row lists its cells from left to right, each with the columns it covers.
function tableBlock(node, options, look, side) {
  const { left } = options;
  const rows = [], held = [], pictures = [];
  for (const row of node.rows) {
    const outer = [row, row.parentNode].find(isHidden);
    if (outer) { if (holdsMore(row)) left.hidden++; continue; }
    const cells = [];
    let at = 0;
    const holdOver = () => { while (held[at]?.rows > 0) { const { span } = held[at]; held[at].rows--; cells.push({ at, span, text: '' }); at += span; } };
    for (const item of row.cells) {
      if (isHidden(item)) { if (holdsMore(item)) left.hidden++; continue; }
      holdOver();
      const own = [row.parentNode, row, item].reduce((outer, part) => directionOf(part, outer), side);
      const blocks = blocksIn(item, options, [row.parentNode, row, item].reduce((outer, part) => styleOf(part, outer, left), look), own), span = Math.min(1000, item.colSpan || 1);
      pictures.push(...blocks.filter(block => block.type === 'image'));
      cells.push({ at, span, text: blocksText(blocks), align: cellAlign(item, own), own: true });
      if (item.rowSpan !== 1) held[at] = { rows: item.rowSpan === 0 ? Infinity : item.rowSpan - 1, span };
      at += span;
    }
    holdOver();
    if (cells.some(item => item.own)) rows.push(cells);
  }
  // Only columns in which a cell begins take up room.
  const starts = [...new Set(rows.flat().filter(item => item.own).map(item => item.at))].sort((a, b) => a - b);
  if (!starts.length) return pictures;
  const table = rows.map(cells => {
    const out = [];
    let next = 0;
    for (const { at, span, text, align } of cells) {
      const from = starts.findIndex(start => start >= at), covered = starts.filter(start => start >= at && start < at + span).length;
      if (!covered) continue;
      for (; next < from; next++) out.push('');
      out.push(covered > 1 || align ? { text, span: covered, align } : text);
      next += covered;
    }
    for (; next < starts.length; next++) out.push('');
    return out;
  });
  return [{ type: 'table', headers: table[0], rows: table.slice(1), ...(side ? { direction: side } : {}) }, ...pictures];
}
const blocksText = blocks => blocks.map(block => block.type === 'image' ? null
  : block.type === 'table' ? [block.headers, ...block.rows].map(row => row.map(value => value?.text ?? value).filter(Boolean).join('  ')).join('\n')
  : ' '.repeat(Math.max(0, (block.depth || 0) - (block.marker ? 1 : 0)) * 2) + (block.marker ? block.marker + ' ' : '') + (block.direction === 'rtl' || block.direction && hasRight(block.text) ? toward(block.text, block.direction === 'rtl' ? 'right' : 'left') : block.text)).filter(text => text !== null).join('\n');
// 'rtl' or 'ltr' if a page states the direction of its text here, or '' when the first letter decides
function directionOf(node, outer) {
  const own = (node.style?.direction || node.getAttribute?.('dir') || '').trim().toLowerCase();
  return own === 'rtl' || own === 'ltr' ? own : own === 'auto' ? '' : outer;
}
const directionAround = node => (node?.nodeType === 1 ? directionOf(node, directionAround(node.parentNode)) : '');
// `spaces` keeps tabs and repeated spaces, which are visible in a Word document but not in a page.
// `left` counts what the document does not get: pictures that are only linked, those of them without a description, hidden parts,
// and links to other files. Its `targets` are the links to places in the document. `styles` marks the formatting inside the paragraphs.
const htmlBlocks = (markup, options) => blocksIn(blankInvisible(readPage(markup, part => { if (holdsMore(part)) options.left.hidden++; }), options.left), options, {});
function blocksIn(root, options, look, direction = directionAround(root)) {
  const { spaces = false, left, styles } = options, all = [];
  // Links find a block by the names that stand before or in it.
  let ids = [];
  const blocks = { push(...list) { for (const block of list) { all.push({ ...block, ...(direction && !block.direction ? { direction } : {}), ...(ids.length ? { ids } : {}) }); ids = []; } } };
  const named = node => { for (const id of [node.id, node.nodeName === 'A' && node.getAttribute('name')]) if (id) ids.push(id); };
  let inline = '', pictures = [], marker = '', style = {}, indent = 0, depth = 0;
  // Ends a paragraph: neighbouring text and inline elements become one block. Pictures inside a sentence follow it.
  const flush = () => {
    // \x1f stands at the edges of a button or another box: a space, except next to a space or punctuation.
    const label = spaces && inline.match(wordMarker);
    let text = (label ? inline.replace(wordMarker, '') : inline).replace(/\x1f+/g, '\x1f').replace(/(^|[\s([{«“‘„¿¡][\u{e0100}-\u{e01ef}]*)\x1f|\x1f(?=[\s.,;:!?)\]}»”’…%]|$)/gu, '$1').replaceAll('\x1f', ' ');
    if (spaces) text = text.replace(/[\r\n\f]+/g, ' ').replace(/\v/g, '\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd();
    else text = text.replace(/[ \t\r\n\f]+/g, ' ').replace(/ ?\v ?/g, '\n').replace(/^[ \n]+|[ \n]+$/g, '');
    let space = indent;
    if (label) {
      marker ||= label[2];
      // A numbered heading or another paragraph with a number that mammoth does not make a list item.
      if (!indent && style.type === 'heading') { text = (marker + ' ' + text).trim(); marker = ''; } else space ||= markerRoom(label[1]);
    }
    if (text || marker) blocks.push({ ...style, text, ...(spaces && text.includes('\t') ? { tabs: true } : {}), ...(space ? { indent: space, depth } : {}), ...(marker ? { marker } : {}) });
    blocks.push(...pictures);
    inline = ''; pictures = []; marker = '';
  };
  const within = (change, visitAll) => {
    const before = { style, indent, depth };
    if ('style' in change) style = change.style;
    if (change.indent) { indent += change.indent; depth++; }
    visitAll();
    flush();
    ({ style, indent, depth } = before);
  };
  const children = node => { for (const child of node.childNodes) visit(child); };
  const pending = () => /[^\s\x1f]/.test(inline);
  const visit = node => styled(node, () => read(node));
  // Everything inside an element has its style as well.
  function styled(node, visitAll) {
    const outer = look;
    if (node.nodeType === 1 && !isHidden(node)) look = styleOf(node, outer, left);
    visitAll();
    look = outer;
  }
  function read(node) {
    if (node.nodeType === 3) { inline += styles.mark(node.data, look); return; }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toUpperCase(), block = startsLine(node, tag);
    if (['SCRIPT', 'STYLE', 'TEMPLATE'].includes(tag)) return;
    if (isHidden(node)) { if (holdsMore(node)) left.hidden++; return; }
    if (tag === 'BR') { inline += '\v'; return; }
    if (tag === 'IMG') {
      const source = node.getAttribute('src') || '';
      if (block && (pending() || pictures.length)) flush();
      inline += '\x1f';
      if (!/^data:image\//i.test(source)) {
        const description = node.getAttribute('alt')?.trim();
        left.pictures++;
        if (description) inline += styles.mark(description, look) + '\x1f'; else left.nameless++;
        return;
      }
      const width = pictureSize(node, 'width'), height = pictureSize(node, 'height');
      const picture = { type: 'image', source, ...(width ? { width } : {}), ...(height ? { height } : {}) };
      if (pending() || marker) pictures.push(picture); else blocks.push(picture);
      return;
    }
    if (tag === 'INPUT') { inline += node.type === 'checkbox' ? node.checked ? '\x1f[x]\x1f' : '\x1f[ ]\x1f' : '\x1f'; return; }
    if (['IFRAME', 'OBJECT'].includes(tag)) { inline += '\x1f'; return; }
    if (!block) {
      named(node);
      const edge = standsApart(node, tag) ? '\x1f' : tag === 'TSPAN' && node.hasAttribute('x') ? '\v' : '';
      inline += edge; children(node); inline += edge === '\v' ? '' : edge;
      return;
    }
    // A list item that starts with a paragraph or a heading keeps its number or bullet on that line.
    if (pending() || pictures.length || marker && ['UL', 'OL', 'MENU', 'TABLE', 'TEXTAREA', 'HR', ...preTags].includes(tag)) flush();
    inline = '';
    named(node);
    const side = direction;
    direction = directionOf(node, direction);
    if (tag === 'TABLE' || preTags.includes(tag)) node.querySelectorAll('[id], a[name]').forEach(named);
    if (tag === 'TABLE') {
      if (node.caption) within({}, () => visit(node.caption));
      blocks.push(...tableBlock(node, options, look, direction));
    } else if (tag === 'TEXTAREA') {
      const text = withoutMarks(node.defaultValue).trimEnd();
      if (text) blocks.push({ ...(usesColumns(text) ? { type: 'code' } : {}), text, ...(indent ? { indent, depth } : {}) });
    } else if (preTags.includes(tag)) {
      const typed = (child, look) => child.nodeType === 3 ? styles.mark(child.data, { ...look, code: false }) : child.nodeName === 'BR' ? '\n' : child.nodeType !== 1 ? '' : isHidden(child) ? (holdsMore(child) && left.hidden++, '') : inside(child, styleOf(child, look, left));
      const inside = (node, look) => [...node.childNodes].map(child => typed(child, look)).join('');
      const text = lineUp(inside(node, look).trimEnd());
      // In a Word document, lines in a typewriter font that are not lined up stay ordinary paragraphs.
      if (spaces && !usesColumns(withoutMarks(text))) blocks.push(...text.split('\n').filter(line => line.trim()).map(line => ({ text: line.trim(), ...(indent ? { indent, depth } : {}) })));
      else if (text) blocks.push({ type: 'code', text, direction: direction || 'ltr', ...(indent ? { indent, depth } : {}) });
    } else if (/^H[1-6]$/.test(tag)) within({ style: { type: 'heading', size: 24 - Number(tag[1]) * 2 } }, () => children(node));
    else if (['UL', 'OL', 'MENU'].includes(tag)) {
      const { markers, indent } = listMarkers(node, spaces);
      within({ indent }, () => {
        for (const child of node.childNodes) {
          if (markers.has(child)) { flush(); named(child); marker = markers.get(child); const outer = direction; direction = directionOf(child, outer); styled(child, () => children(child)); flush(); direction = outer; } else visit(child);
        }
      });
    } else if (tag === 'LI') within({ indent: 18 }, () => { marker = '•'; children(node); });
    else within({ indent: ['BLOCKQUOTE', 'DD'].includes(tag) ? 18 : 0 }, () => children(node));
    direction = side;
  }
  children(root);
  flush();
  // A name behind the last block leads to that block.
  if (ids.length && all.length) all[all.length - 1] = { ...all.at(-1), ids: [...all.at(-1).ids || [], ...ids] };
  return all;
}
// Marks would count as characters when a tab is filled up.
const lineUp = text => withoutMarks(text) === text || !text.includes('\t') ? text : splitLines(text).map(line => {
  let column = 0;
  return line.split(/(\t)/).map(part => {
    const out = part === '\t' ? ' '.repeat(8 - column % 8) : part;
    column += Array.from(withoutMarks(out)).length;
    return out;
  }).join('');
}).join('\n');
// Text that is indented or lined up with spaces or tabs needs a fixed-width font. One double space alone is no column.
const usesColumns = text => /\t|^ {2,}\S|\S {3,}\S/m.test(text) || (text.match(/^.*[^\s.!?:;,…"'”’)] {2}\S.*$/gm) || []).length > 1;
const drawing = 'http://schemas.openxmlformats.org/drawingml/2006/main', links = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const slideText = paragraph => [...paragraph.getElementsByTagNameNS(drawing, '*')].map(node => node.localName === 't' ? node.textContent : node.localName === 'br' ? '\n' : '').join('').replace(/^\s*\n/, '').trimEnd();
// Whether the slide says that a paragraph is read from the right
const slideSide = paragraph => (/^(?:1|true)$/.test([...paragraph.children].find(({ localName }) => localName === 'pPr')?.getAttribute('rtl')) ? { direction: 'rtl' } : {});
// The slides in the order of the presentation. File names give the order only when the presentation does not list any slide.
async function slideOrder(entries, read) {
  const byName = new Map(entries.map(entry => [entry.filename.toLowerCase(), entry]));
  const presentation = byName.get('ppt/presentation.xml'), relations = byName.get('ppt/_rels/presentation.xml.rels');
  if (presentation && relations) {
    const parse = async entry => new DOMParser().parseFromString(await read(entry), 'application/xml');
    const targets = new Map([...(await parse(relations)).getElementsByTagNameNS('*', 'Relationship')].map(node => [node.getAttribute('Id'), node.getAttribute('Target') || '']));
    const listed = [...(await parse(presentation)).getElementsByTagNameNS('*', 'sldId')].map(node => targets.get(node.getAttributeNS(links, 'id')))
      .map(target => target && byName.get(decodeURI(new URL(target, 'http://package/ppt/presentation.xml').pathname).slice(1).toLowerCase())).filter(Boolean);
    if (listed.length) return listed;
  }
  return entries.filter(entry => /^ppt\/slides\/slide\d+\.xml$/.test(entry.filename))
    .sort((a, b) => Number(a.filename.match(/(?<!\d)(\d+)\.xml$/)[1]) - Number(b.filename.match(/(?<!\d)(\d+)\.xml$/)[1]));
}
// Word paragraphs in a fixed-width font become PRE, so that text lined up with spaces stays lined up.
const typewriter = 'LocalKit typewriter', fixedWidth = /\bmono\b|^(?:andale mono|cascadia (?:code|mono)|consolas|courier|fira code|inconsolata|lucida console|menlo|monaco|source code)/i;
// mammoth itself follows lists five levels deep. Word has nine.
// Its own rules for headings come after ours, and a heading can be numbered on any level.
const headings = [1, 2, 3, 4, 5, 6].flatMap(level => [`p.Heading${level}`, `p[style-name='Heading ${level}']`, `p[style-name='heading ${level}']`].map(style => `${style} => h${level}:fresh`));
const deepLists = [6, 7, 8, 9].flatMap(level => [['ordered', 'ol'], ['unordered', 'ul']].map(([kind, tag]) => `p:${kind}-list(${level}) => ${'ul|ol > li > '.repeat(level - 1)}${tag} > li:fresh`));
const wordParts = element => (element.children || []).flatMap(child => [child, ...wordParts(child)]);
function markTypewriter(element) {
  if (!element.children) return element;
  const kinds = element.children.map(child => {
    if (child.type !== 'paragraph' || child.numbering || /^heading/i.test(child.styleName)) return '';
    const parts = wordParts(child), runs = parts.filter(part => part.type === 'run' && part.children.some(item => item.value?.trim()));
    if (parts.some(part => part.type === 'image' || part.type === 'checkbox')) return '';
    if (!runs.length) return 'blank';
    return /preformatted|plain text|source code/i.test(child.styleName) || runs.every(run => fixedWidth.test(run.font)) ? 'fixed' : '';
  });
  // An empty line between two such paragraphs belongs to them.
  for (let i = 0; i < kinds.length; i++) {
    let end = i;
    while (kinds[end] === 'blank') end++;
    if (end > i && kinds[i - 1] === 'fixed' && kinds[end] === 'fixed') kinds.fill('empty line', i, end);
    i = end;
  }
  const marked = { styleId: 'localkit-typewriter', styleName: typewriter }, space = [{ type: 'run', children: [{ type: 'text', value: ' ' }] }];
  return { ...element, children: element.children.map((child, i) => kinds[i] === 'fixed' ? { ...child, ...marked }
    : kinds[i] === 'empty line' ? { ...child, ...marked, children: space } : markTypewriter(child)) };
}
const paper = choice('paper', 'Page size', Object.keys(paperSizes));
for (const [id, format, mime, about] of [
  ['text-to-pdf', 'Text', '.txt,text/plain', 'Turn plain text or a TXT file into a PDF with pages, with an optional title, logo and footer.'],
  ['markdown-to-pdf', 'Markdown', '.md,.markdown,text/markdown', 'Convert local Markdown content to a paginated PDF.'],
  ['html-to-pdf', 'HTML', '.html,.htm,text/html', 'Convert local HTML content to a paginated PDF.'],
  ['docx-to-pdf', 'DOCX', '.docx', 'Turn a Word document (DOCX) into a PDF with its text, lists and tables; complex layout may change.'],
  ['pptx-to-pdf', 'PPTX', '.pptx', 'Turn the text of PowerPoint slides (PPTX) into a PDF, in slide order and without the artwork.'],
]) {
  const office = format === 'DOCX' || format === 'PPTX';
  tools[id] = tool(about, [...(office ? [] : [text('input', format)]), files(mime, false, 'Open ' + format + ' file'), paper, field('title', 'Document title (optional)'), ...brandFields], (office ? run => run : withFileText)(async ({ input, files, paper, title, headerText, logoImage, watermarkImage, watermarkText, watermarkOpacity, footerText, accent }, { signal } = {}) => {
    await Promise.all([needWordLists(), needRender(), needStyles(), needPdfText(), needDirections(), ...(office ? [needZip()] : [])]);
    let blocks, note;
    const file = files[0], left = { pictures: 0, nameless: 0, hidden: 0, links: 0, targets: [] }, styles = textStyles();
    const aboutLinks = () => { styles.connect(blocks); return linksNote({ links: left.links, lost: left.targets.filter(link => !styles.leads(link)).length }); };
    if (format === 'DOCX') {
      const { default: mammoth } = await import('mammoth/mammoth.browser.js');
      const { bytes, failed, lost } = await numberWordLists(requireFile(files, 'DOCX'));
      const content = await mammoth.convertToHtml({ arrayBuffer: bytes }, { transformDocument: markTypewriter, styleMap: ['u => u', `p[style-name='${typewriter}'] => pre:separator('\\n')`, ...headings, ...deepLists] })
        // mammoth answers files of other kinds with advice for programmers.
        .catch(async error => {
          if (!/zip|main document part|\.docx/i.test(error.message)) throw error;
          await (await openZip(file, { kind: 'a Word document (.docx)' })).close();
          throw new Error(`"${file.name}" is not a Word document (.docx).`);
        });
      blocks = htmlBlocks(content.value, { spaces: true, left, styles });
      note = ['The PDF has the text, lists, tables and pictures of the document. Complex Word layout may change.', wordLeftOut(lost), aboutLinks(),
        failed && 'The list numbers in this file could not be read, so every list is counted from 1.'].filter(Boolean).join(' ');
    } else if (format === 'PPTX') {
      const zip = await openZip(requireFile(files, 'PPTX'), { kind: 'a PowerPoint file (.pptx)' }), { TextWriter } = await import('@zip.js/zip.js'), damaged = [];
      try {
        const slides = await slideOrder(zip.entries, entry => entry.getData(new TextWriter(), { useWebWorkers: false }));
        blocks = [];
        for (const [i, slide] of slides.entries()) {
          if (i > 0) blocks.push({ type: 'page' });
          const xml = new DOMParser().parseFromString(await slide.getData(new TextWriter(), { useWebWorkers: false }), 'application/xml');
          if (xml.getElementsByTagName('parsererror').length) damaged.push(i + 1);
          const content = [...xml.getElementsByTagNameNS(drawing, 'p')].map(node => ({ text: slideText(node), node })).filter(({ text }) => text)
            .map(({ text, node }) => ({ text, ...(hasRight(text) ? slideSide(node) : {}) }));
          blocks.push({ ...content[0], type: 'heading', text: content[0]?.text.trim() || 'Slide ' + (i + 1) }, ...content.slice(1).map(block => ({ ...block, tabs: true })));
        }
      } finally { await zip.close(); }
      note = 'This export preserves slide order and text using a simple layout. Artwork and presentation effects require a desktop presentation app.'
        + (damaged.length ? ` ${damaged.length === 1 ? 'Slide' : 'Slides'} ${damaged.slice(0, 5).join(', ')}${damaged.length > 5 ? ` and ${damaged.length - 5} more` : ''} ${damaged.length === 1 ? 'is' : 'are'} damaged in the file, so a part of the text is missing.` : '');
    } else {
      if (!input.trim()) throw new Error('Enter content or choose a file.');
      blocks = format === 'Text' ? [{ text: input, ...(usesColumns(input) ? { type: 'code' } : {}) }] : htmlBlocks(format === 'Markdown' ? await showMarkdown(input, { signal, link: href => { if (!/^\s*(?:#|$|\/\/|[a-z][a-z\d+.-]*:)/i.test(href)) left.links++; } }) : input, { left, styles });
      const { pictures, nameless, hidden } = left, one = pictures === 1;
      note = [format === 'Markdown' && await frontmatterNote(input, { signal }),
        format === 'HTML' && 'This export uses the document structure and supported embedded images. Stylesheets and scripts are excluded.',
        pictures && `${one ? '1 picture is' : pictures + ' pictures are'} only linked and not part of the file. ${nameless === pictures ? `${one ? 'It has' : 'They have'} no description and ${one ? 'was' : 'were'} left out.` : `The PDF shows ${one ? 'its description' : 'their descriptions'} instead.${nameless ? ` ${nameless} without one ${nameless === 1 ? 'was' : 'were'} left out.` : ''}`}`, aboutLinks(),
        hidden && `${hidden === 1 ? '1 part' : hidden + ' parts'} that the page hides ${hidden === 1 ? 'was' : 'were'} left out.`].filter(Boolean).join(' ');
    }
    if (!blocks.length) throw new Error(left.hidden ? 'The page hides all of its text, so there is nothing to export.' : 'There was no readable content to export.');
    // The signs that choose a variant of a Japanese character would be read as marks of `styles`, and the fonts have no variants.
    const heading = title.trim(), above = withoutMarks(headerText || '').trim();
    if (heading) blocks.unshift({ type: 'heading', text: withoutMarks(heading), size: 30 });
    if (above) blocks.splice(heading ? 1 : 0, 0, { text: above, type: 'muted' });
    const pdf = await documentPDF(blocks, { paper, title: heading, landscape: format === 'PPTX', brand: await brandFrom({ logoImage, watermarkImage, watermarkText: withoutMarks(watermarkText || ''), watermarkOpacity, footerText: withoutMarks(footerText || ''), accent }, { paper, landscape: format === 'PPTX' }), styles, warn: message => { note = [note, message].filter(Boolean).join(' '); }, signal });
    return { ...(note ? { note } : {}), files: [download((file ? basename(file.name) : 'document') + '.pdf', pdf, 'application/pdf')] };
  }), { action: 'Create PDF' });
}
