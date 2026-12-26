// Spreadsheet cells: reads .xlsx workbooks into plain values and writes tables as .xlsx, through exceljs. Also decodes
// CSV, JSON and other text files that hold tables.
// No page access, so Node can test it.
import { decodeChosen, decodeText, encodingNote } from './decode.js';
import { nameCounter } from './file-names.js';
import { dayOrder, isInDigits, readMoment } from './dates.js';
import { exactNumber, extent, readColumn, readNumber, withPoint } from './numbers.js';
import { withoutOpen } from './pieces.js';

const DAY = 86400000;
const two = value => String(value).padStart(2, '0');

// ---- Dates and times ----

// 09:30, or 09:30:15 when there are seconds.
export const clock = (seconds, withSeconds, fraction = '') => `${two(Math.floor(seconds / 3600))}:${two(Math.floor(seconds / 60) % 60)}` + (withSeconds || seconds % 60 || fraction ? ':' + two(seconds % 60) + fraction : '');
// The first section of a number format without its literal text, colours and languages: '[$-409]d. mmm "at" hh:mm' gives 'd. mmm  hh:mm'.
const shownFormat = format => String(format || '').replace(/"[^"]*"|[\\_*]./g, '').replace(/\[(?<!\[[^\]]*?\[)(?!(?:h+|m+|s+)\])[^\]]*\]/gi, '').split(';')[0];
// AM/PM says that the format shows a time, and its M is no month.
const formatLetters = format => shownFormat(format).replace(/am\/pm|a\/p/gi, 'h').replace(/[^ymdhs[\]: ]/gi, '');
const ELAPSED = /\[(?:h+|m+|s+)\]/i;
const durationText = (milliseconds, letters) => {
  const seconds = Math.round(Math.abs(milliseconds) / 1000);
  return (milliseconds < 0 && seconds ? '-' : '') + clock(seconds, /s/i.test(letters));
};
// Dates as 2024-03-05, times as 09:30, both as 2024-03-05 09:30, and durations with a format such as [h]:mm as 30:15.
// exceljs gives dates in UTC. A part that the format hides is written as well if it is there, so that nothing is lost.
function dateText(date, format, base) {
  const letters = formatLetters(format), since = date.getTime() - base;
  if (Number.isNaN(since)) return '';
  if (ELAPSED.test(letters)) return durationText(since, letters);
  // exceljs also takes formats such as 0.0\m for dates, and gives them without the backslash.
  if (!/[ymdhs]/i.test(letters) || /[0#?]/.test(shownFormat(format).replace(/s\.0+/gi, ''))) return Number((since / DAY).toFixed(8));
  const parts = /s\.0/i.test(format) ? 1 : 1000;
  const rounded = new Date(base + Math.round(since / parts) * parts);
  const milliseconds = rounded.getUTCMilliseconds();
  const seconds = Math.floor((rounded.getTime() - rounded.setUTCHours(0, 0, 0, 0)) / 1000);
  const day = `${String(rounded.getUTCFullYear()).padStart(4, '0')}-${two(rounded.getUTCMonth() + 1)}-${two(rounded.getUTCDate())}`;
  const showsTime = /[hs]/i.test(letters), hasTime = seconds > 0 || milliseconds > 0;
  if (!showsTime && !hasTime) return day;
  const time = clock(seconds, /s/i.test(letters), milliseconds ? '.' + String(milliseconds).padStart(3, '0') : '');
  const showsDay = /[yd]|mmm/i.test(letters) || !showsTime;
  return since >= 0 && since < DAY && (hasTime || !showsDay) ? time : `${day} ${time}`;
}

// ---- Reading ----

const COLOR = /^(?:black|blue|cyan|green|magenta|red|white|yellow|color ?\d+)$/i;
// One section of a number format as { before, after, grouped, places }, or null when it is more than digits, a sign, a
// currency and %. Room and filling, as in _-* #,##0.00, are left out.
function numberParts(section) {
  let digits = null, before = '', after = '';
  for (const [, quote, escaped, currency, bracket, pad, pattern, other] of section.matchAll(/"([^"]*)"|\\(.)|\[\$([^\]-]*)(?![^\]-])[^\]]*\]|\[([^\]]*)\]|([_*].)|([#0?.,]+)|(.)/gsu)) {
    if (pad || bracket !== undefined && COLOR.test(bracket)) continue;
    if (bracket !== undefined || pattern && digits !== null || other && !/[-+()%$€£¥₹\s]/.test(other)) return null;
    const text = quote ?? escaped ?? currency ?? other ?? '';
    if (pattern) digits = pattern; else if (digits === null) before += text; else after += text;
  }
  const [, whole, , places = ''] = /^((?:[#0]*,)?#*0?)(\.(0*)#*)?$/.exec(digits ?? '-') || [];
  return whole === undefined ? null : { before, after, grouped: whole.includes(','), places: places.length };
}
function sectionText(number, section, percent) {
  const parts = numberParts(section);
  if (!parts) return null;
  const digits = String(Number((percent ? Number(number + 'e2') : number).toPrecision(15)));
  if (digits.includes('e')) return null;
  const [whole, places = ''] = digits.split('.');
  const decimals = places.padEnd(parts.places, '0');
  return (parts.before + (parts.grouped ? whole.replace(/\B(?=(?:\d{3})+$)/g, ',') : whole) + (decimals && '.' + decimals) + parts.after).replace(/[\s\u00a0]+/g, ' ').trim();
}
// A number as its cell shows it: 12%, $1,200.50, (50.00), 1.50. Digits that the format hides are written as well. A form
// that excelCell() would not read as the same number, such as 5 kg, is left out, and the number is returned.
export function shownNumber(value, format) {
  if (!format || /^general$/i.test(format)) return value;
  const sections = Array.from(withoutOpen(format, '[', ']').matchAll(/(?:"[^"]*"|\\.|\[[^\]]*\]|[^;])+/gs), ({ 0: { length }, index }) => format.slice(index, index + length)), size = Math.abs(value), percent = section => section?.replace(/"[^"]*"|\\./g, '').includes('%');
  const own = value < 0 ? sections[1] : value === 0 ? sections[2] : null, [first] = sections;
  for (const text of [own && sectionText(size, own, percent(own)), first && (value < 0 ? '-' : '') + (sectionText(size, first, percent(first)) ?? '')]) {
    if (text && Object.is(excelCell(text, readColumn([text])[0])[0], value)) return text;
  }
  return value;
}

// The format of a cell when it is one for numbers, else ''. Dates and times have their own form here.
const numberFormat = format => !format || format === '@' || /^general$/i.test(format) || /[ymdhs]/i.test(formatLetters(format)) ? '' : format;

const lineBreaks = text => text.replaceAll('\r\n', '\n');
function plainValue(value, format, base) {
  // exceljs reads a number cell without digits as NaN.
  if (value === null || value === undefined || Number.isNaN(value)) return '';
  if (typeof value === 'string') return lineBreaks(value);
  if (typeof value === 'number') return ELAPSED.test(formatLetters(format)) ? durationText(value * DAY, formatLetters(format)) : value;
  if (value instanceof Date) return dateText(value, format, base);
  if (Array.isArray(value.richText)) return lineBreaks(value.richText.map(part => part.text ?? '').join(''));
  if (value.hyperlink !== undefined) {
    const shown = plainValue(value.text, format, base);
    return shown === '' ? String(value.hyperlink ?? '') : shown;
  }
  if (value.error) return String(value.error);
  return typeof value === 'boolean' ? value : '';
}
// exceljs reads the results of formulas with a date format as dates even if they are texts or errors, and dates in ISO
// form (t="d") as the number of their year. Both are turned into what exceljs reads correctly.
const CELL = /<((?:\w+:)?c)\b(?<!<(?:\w+:)?c\b[^>]*?<(?:\w+:)?c)([^>]*?\bt\s*=\s*["'](?:str|e|b|d)["'][^>]*?)(\/?)>/g;
const ISO_CELL = /(<(?:\w+:)?c\b(?<!<(?:\w+:)?c\b[^>]*?<(?:\w+:)?c)[^>]*?\bt\s*=\s*["'])d(["'][^>/]*>(?:(?!<(?:\/(?:\w+:)?c>|(?:\w+:)?c\s))[\s\S])*?<(?:\w+:)?v>)([^<]*)/g;
const isoText = value => {
  const [, day = '', time = ''] = /^(\d{4}-\d\d-\d\d)?T?(\d\d:\d\d(?::\d\d(?:\.\d+)?)?)?(?:Z|[+-]\d\d:\d\d)?$/.exec(value.trim()) || [];
  if (!day && !time) return value;
  const short = time.replace(/(\.(?:\d*[1-9])?)0+$/, '$1').replace(/\.$/, '').replace(/^(\d\d:\d\d):00$/, '$1');
  return day && (!short || short === '00:00') ? day : [day, short].filter(Boolean).join(' ');
};
const cleanSheet = xml => xml.replace(ISO_CELL, (_, start, middle, value) => start + 'str' + middle + isoText(value)).replace(CELL, (_, name, attributes, end) => `<${name}${attributes.replace(/\ss\s*=\s*["']\d+["']/, '')}${end}>`);
// Cells with a formula and no result: <f>…</f> without <v>, or with an empty one. In a text cell (t="str") an empty <v> is the
// result "".
const FORMULA_ONLY = /<(?:\w+:)?c\b([^<>]*)>\s*<(?:\w+:)?f\b[^<>]*(?:\/>|>[^<]*<\/(?:\w+:)?f>)\s*(<(?:\w+:)?v\b[^<>]*(?:\/>|>\s*<\/(?:\w+:)?v>)\s*)?<\/(?:\w+:)?c>/g;
function countUncomputed(xml) {
  let count = 0;
  for (const [, attributes, value] of xml.matchAll(FORMULA_ONLY)) if (!value || !/\st\s*=\s*["']str["']/.test(attributes)) count++;
  return count;
}
// exceljs gives nothing for both, so the result "" of a formula gets a text of its own on the way through it.
const EMPTY_RESULT = '\ue000empty\ue000';
const markEmpty = xml => xml.replace(FORMULA_ONLY, (cell, attributes, value) => {
  const [, name] = /^<((?:\w+:)?v)\b[^<>]*(?:\/>|><)/.exec(value ?? '') ?? [];
  return name && /\st\s*=\s*["']str["']/.test(attributes) ? cell.replace(value, `<${name}>${EMPTY_RESULT}</${name}>`) : cell;
});
async function cleanWorkbook(bytes, written, { ZipReader, ZipWriter, BlobReader, BlobWriter, TextReader, TextWriter, Uint8ArrayReader, Uint8ArrayWriter }) {
  // Tolerant, because exceljs also reads files with names such as /xl/workbook.xml and ../note.txt.
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { strictness: 'tolerant' }), changed = new Map();
  let uncomputed = 0;
  try {
    // Of several entries with the same name exceljs uses the last one, and ZipWriter accepts only one.
    const entries = [...new Map((await reader.getEntries()).map(entry => [entry.filename, entry])).values()];
    for (const entry of entries) if (/^\/*xl\/worksheets\/[^/]+\.xml$/i.test(entry.filename)) {
      const xml = await entry.getData(new TextWriter()), clean = cleanSheet(written ? markEmpty(xml) : xml);
      uncomputed += countUncomputed(xml);
      if (clean !== xml) changed.set(entry.filename, clean);
    }
    if (!changed.size) return { bytes, uncomputed };
    const writer = new ZipWriter(new Uint8ArrayWriter(), { level: 0 });
    for (const entry of entries) if (!entry.directory) {
      const text = changed.get(entry.filename);
      await writer.add(entry.filename, text === undefined ? new BlobReader(await entry.getData(new BlobWriter())) : new TextReader(text));
    }
    return { bytes: await writer.close(), uncomputed };
  } finally { await reader.close(); }
}
const starts = (bytes, ...first) => first.every((byte, i) => bytes[i] === byte);
// 'xlsx' for any ZIP file, 'xls' for an old Excel or Word file, 'locked' for an Office file that needs a password, or ''.
export function workbookKind(bytes) {
  if (starts(bytes, 0x50, 0x4b, 3, 4)) return 'xlsx';
  if (!starts(bytes, 0xd0, 0xcf, 0x11, 0xe0)) return '';
  const name = 'EncryptedPackage';
  for (let at = bytes.indexOf(0x45); at >= 0; at = bytes.indexOf(0x45, at + 1)) if ([...name].every((char, i) => bytes[at + i * 2] === char.charCodeAt(0) && bytes[at + i * 2 + 1] === 0)) return 'locked';
  return 'xls';
}
const REFUSED = {
  xls: 'This file is in the old Excel format (.xls). Open it in Excel or LibreOffice, save it as .xlsx and open that file here.',
  locked: 'This workbook is protected with a password. Open it in Excel or LibreOffice, remove the password and save it again.',
  '': 'This file could not be read as an Excel workbook. Only modern .xlsx files are supported.',
};
const MERGED = 1, FORMULA = 6; // cell types of exceljs
// The formula of a cell, or '' for one that fills several cells.
function formulaText(cell) {
  if (cell.value?.shareType === 'array') return '';
  try { return cell.formula ? '=' + cell.formula : ''; } catch { return ''; }
}
// `written` and `short` are for Data Studio, see readWorkbook().
function sheetRows(sheet, base, { written, short }) {
  const rows = [], formulas = [], grouped = new Map();
  sheet.eachRow(row => {
    const cells = [];
    row.eachCell(cell => {
      if (cell.type === MERGED) return;
      const isFormula = cell.type === FORMULA, isEmpty = isFormula && cell.result === EMPTY_RESULT;
      const plain = isEmpty ? '' : plainValue(isFormula ? cell.result : cell.value, cell.numFmt, base);
      let value = written && typeof plain === 'number' ? shownNumber(plain, cell.numFmt) : plain;
      if (written && isFormula) {
        const text = formulaText(cell), format = numberFormat(cell.numFmt), computed = plain !== '' || isEmpty;
        formulas.push({ r: row.number - 1, c: cell.col - 1, text, computed, ...format && { format } });
        if (!computed) value = text;
      }
      if (value === '') return;
      while (cells.length < cell.col - 1) cells.push('');
      cells.push(value);
      if (value !== plain && String(value).includes(',')) grouped.set(cell.col - 1, [...grouped.get(cell.col - 1) || [], [cells, plain]]);
    });
    if (!cells.length) return;
    while (rows.length < row.number - 1) rows.push([]);
    rows.push(cells);
  });
  // Next to a text such as 0,5 nobody could say whether 1,250 is 1250.
  for (const [c, numbers] of grouped) if (readColumn(rows.map(row => String(row[c] ?? ''))).includes(null)) {
    for (const [cells, plain] of numbers) if (readColumn([...rows.map(row => String(row[c] ?? '')), cells[c]]).at(-1) !== plain) cells[c] = plain;
  }
  if (short) return { rows, ...written && { formulas } };
  const width = extent([0, ...rows.map(row => row.length)])[1];
  // One stray value far to the right would add hundreds of millions of empty cells, which no browser holds.
  const uneven = width * rows.length > 2e7;
  if (!uneven) for (const row of rows) while (row.length < width) row.push('');
  return { rows, ...uneven && { uneven }, ...written && { formulas } };
}
// Reads the bytes of an .xlsx file. Each sheet is { name, rows } with rows of equal length, from cell A1 to the last cell
// that holds something. Empty rows in between are kept. A sheet that would have more than 20 million cells that way has
// `uneven: true`, and its rows end at their last value. With `short` they always do. Cells are numbers, true, false or
// text, and '' when empty:
//   dates and times   2024-03-05, 09:30, 2024-03-05 09:30, durations 30:15, never shifted by a time zone
//   formulas          their saved result. `uncomputed` counts the formulas that were saved without one
//   merged cells      the value in the first cell, '' in the others
//   links, rich text, errors   the text that is shown, such as #N/A
// With `written` numbers are texts where their format shows more than digits: 12%, $1,200.50, (50.00), 1.50. Then each
// sheet also has `formulas`: { r, c, text, computed, format } with the place in `rows`, the formula as it is in the file, or '',
// whether its result was saved, which can be the empty text, and its number format if it has one. In `rows` a formula without
// a result stands for itself. See takeFormulas().
// Throws an error that can be shown to the user when the file is not a readable .xlsx workbook.
export async function readWorkbook(input, { written = false, short = false } = {}) {
  const source = input instanceof Uint8Array ? input : new Uint8Array(input), kind = workbookKind(source);
  if (kind === 'xls' || kind === 'locked') throw new Error(REFUSED[kind]);
  // Loaded before the file is read, so that a part that cannot be loaded is not taken for a fault in the file.
  const [{ default: ExcelJS }, zip] = await Promise.all([import('exceljs'), import('@zip.js/zip.js')]);
  const workbook = new ExcelJS.Workbook();
  let uncomputed;
  try {
    const clean = await cleanWorkbook(source, written, zip);
    uncomputed = clean.uncomputed;
    // Drawings, tables and rules hold no cell values, and exceljs stops at some of them.
    await workbook.xlsx.load(clean.bytes, { ignoreNodes: ['drawing', 'picture', 'tableParts', 'dataValidations', 'conditionalFormatting', 'extLst', 'autoFilter'] });
  } catch { throw new Error(REFUSED['']); }
  if (!workbook.worksheets.length) throw new Error(REFUSED['']);
  const base = workbook.properties.date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  return { sheets: workbook.worksheets.map(sheet => ({ name: sheet.name, ...sheetRows(sheet, base, { written, short }) })), uncomputed };
}

// ---- Text files ----

const CONTROLS = /[\0-\x08\x0e-\x19\x1c-\x1f]/g;
// Decodes the bytes of a CSV, TSV, JSON or other text file. Returns { text, note } without a byte order mark. `note` is a
// sentence for the user when the encoding had to be assumed or characters were lost, else ''. Throws an error that can be
// shown to the user when the file is a picture, a program or another file that is not text. Exported tables can hold a
// few zero bytes, or one in each empty cell.
// With `file`, the encoding that the user has chosen for it counts.
export function readTableText(input, file) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input), start = text => text.slice(0, 4096);
  // UTF-16 without a mark is only assumed for a table: with separators and without control characters. One cell can hold a
  // word of an Indian language.
  const wrong = ({ bom, encoding, text, chosen }) => !bom && !chosen && /^utf-(?:16|32)/.test(encoding) && (encoding.startsWith('utf-16') && start(text).search(CONTROLS) >= 0 || !/[\n\r\t,;:]|^[\u0900-\u0dff\u200c\u200d]+$/.test(start(text)));
  const read = bytes => { const found = decodeText(bytes); return wrong(found) ? decodeText(bytes, 'utf-8') : found; };
  const found = file ? decodeChosen(file, bytes, read) : read(bytes);
  const text = start(found.text), controls = (text.match(CONTROLS) || []).length, zeros = text.split('\0').length - 1, others = controls - zeros;
  const assumed = !found.certain || found.lost > 0;
  if (wrong(found) || !found.chosen && controls > text.length / 2 || assumed && (others > text.length / 20 || zeros && others)) throw new Error('This file does not hold text, so it cannot be opened as a table.');
  return { text: found.text, note: encodingNote(found) };
}

// ---- Typed values of text cells ----

// The number in a cell, or null for text. Codes such as 00501 and 12E4, phone numbers and long IDs are text.
const cellNumber = text => /^[+-]?\d+e\d+$/i.test(text.trim()) ? null : readNumber(text);
// JSON has no +5, .5 or 5.
const jsonDigits = text => text.replace(/^\+/, '').replace(/^-?(?=\.)/, '$&0').replace(/\.(?!\d)/, '');
// What a text cell means, for JSON: a number with all its digits, true, false or the text itself.
export function typedValue(value) {
  if (typeof value !== 'string') return value;
  if (/^(?:true|false)$/i.test(value)) return value.toLowerCase() === 'true';
  return cellNumber(value) === null ? value : exactNumber(jsonDigits(value.trim()));
}
const typedCell = (cell, marks) => { const value = typedValue(marks && typeof cell === 'string' ? withPoint(cell, marks) : cell); return typeof value === 'string' ? cell : value; };
// Which columns have a cell that is text, as typedRows() finds them, for a table that is written in parts.
export function columnsWithText(rows, marks = '') {
  const text = [];
  for (const row of rows) for (let c = 0; c < row.length; c++) text[c] ||= row[c] !== '' && typeof typedCell(row[c], marks) === 'string';
  return text;
}
// Rows of text cells as typed values, for JSON. Empty cells are null in columns without text and '' in the others. `marks`
// is what decimalMarks() gives for the sheet.
export function typedRows(rows, marks = '') {
  const typed = rows.map(row => row.map(cell => typedCell(cell, marks))), text = [];
  for (const row of typed) row.forEach((value, i) => { text[i] ||= typeof value === 'string' && value !== ''; });
  return typed.map(row => row.map((value, i) => value === '' && !text[i] ? null : value));
}

const ERRORS = /^#(?:DIV\/0!|N\/A|NAME\?|NULL!|NUM!|REF!|VALUE!)$/;
const AMOUNT = /^\(?[-+\u2212]?([$€£¥₹]\s?)?[-+\u2212]?(?:0|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d?(?:,\d{2})+,\d{3}|[1-9]\d*)?(\.\d+)?(\s?[$€£¥₹%])?\)?$/;
const quoted = text => text ? `"${text}"` : '';
// Digits before the decimal point, and all digits without leading zeros.
const wholeDigits = text => text.split(/[.e]/i)[0].replace(/\D/g, '').length;
const significantDigits = text => text.replace(/e(?<!e.*?e).*$/i, '').replace(/\D/g, '').replace(/^0+/, '').length;
// Excel shows and keeps at most 15 digits of a number, so longer whole numbers and amounts such as card numbers are text.
const DIGITS = 15;
// Without a number format Excel rounds what is longer than 11 characters, and shows long whole numbers and small decimals
// as 4.00638E+12. Decimals with more than 15 digits, such as 0.30000000000000004, are left to that rounding.
const needsFormat = (text, number, decimals) => /\.\d*0$/.test(text) || significantDigits(text) <= DIGITS && (text.replace(/^-/, '').length > 11 || decimals > 0 && number !== 0 && Math.abs(number) < 1e-4);
// A cell as Excel stores it: [value] or [value, number format]. The format keeps what the cell shows: 2.50, 1,200, $5, 12%.
// `amount` is what readColumn() gives for the cell, and `dayFirst` what dayOrder() gives for its column. The formulas of
// Data Studio read their cells with it as well.
export function excelCell(text, amount, dayFirst) {
  if (text === '') return [null];
  if (/^(?:true|false)$/i.test(text)) return [text.toLowerCase() === 'true'];
  if (ERRORS.test(text)) return [{ error: text }];
  const trimmed = text.trim(), number = cellNumber(text);
  const decimals = (/^[^e]*\.(\d+)$/i.exec(trimmed)?.[1] ?? '').length;
  if (number !== null) {
    if (wholeDigits(trimmed) > DIGITS) return [text];
    if (trimmed.startsWith('+')) return [number, ['+', '-', ''].map(sign => sign + '0' + (decimals ? '.' + '0'.repeat(decimals) : '')).join(';')];
    if (/e/i.test(trimmed) || !needsFormat(trimmed, number, decimals)) return [number];
    return [number, '0' + (decimals ? '.' + '0'.repeat(decimals) : '')];
  }
  const moment = readMoment(text, dayFirst);
  if (moment) return !moment.format ? [text] : [moment.kind === 'time' ? moment.number : new Date(Math.round((moment.number - 25569) * DAY)), moment.format];
  const parts = AMOUNT.exec(trimmed);
  if (parts && /\d/.test(trimmed) && significantDigits(trimmed) <= DIGITS) {
    const [, before = '', places = '', after = ''] = parts, percent = after.endsWith('%');
    const value = percent ? readNumber(trimmed.slice(0, -1).trim().replaceAll('\u2212', '-')) : amount;
    const format = quoted(before) + (trimmed.includes(',') ? '#,##0' : '0') + (places && '.' + '0'.repeat(places.length - 1)) + (percent ? after : quoted(after));
    if (value !== null && value !== undefined && !(percent && before)) return [percent ? Number(value + 'e-2') : value, trimmed.startsWith('(') ? `${format};(${format})` : format];
  }
  return [text];
}

// ---- Writing ----

const FUNCTIONS = { SUM: 'SUM', AVG: 'AVERAGE', AVERAGE: 'AVERAGE', MIN: 'MIN', MAX: 'MAX', COUNT: 'COUNT', COUNTA: 'COUNTA' };
const TOKEN = /\s+|([A-Za-z]+)\s*\(|(\$?[A-Za-z]{1,3}\$?)([1-9]\d*)(?::(\$?[A-Za-z]{1,3}\$?)([1-9]\d*))?(?![\w(])|#REF!|\d*\.?\d+(?![\w.])|[-+*/(),]/y;
// The formula of a Data Studio cell for a file in which the rows start `down` rows further below: =avg(b1:B3)*2 gives
// AVERAGE(B2:B4)*2. Returns null for formulas that mean something else in Excel or that Excel does not know, also when a
// cell lies outside an Excel sheet, which ends at XFD1048576. A range over a whole column still ends there.
export function excelFormula(text, down = 1) {
  if (!text.startsWith('=')) return null;
  const source = text.slice(1).trim(), reference = (column, row) => column.toUpperCase() + (Number(row) + down);
  const outside = (column, row) => column && (/^\$?(?:XF[E-Z]|X[G-Z].|[YZ]..)/i.test(column) || Number(row) + down > 1048576);
  let output = '', before = '', range = false;
  for (TOKEN.lastIndex = 0; TOKEN.lastIndex < source.length;) {
    const match = TOKEN.exec(source);
    if (!match) return null;
    const [token, name, column, row, lastColumn, end] = match;
    if (!token.trim()) continue;
    const lastRow = Number(end) === 1048576 ? 1048576 - down : end;
    if (range && !/^[,)]/.test(token)) return null;
    if (name && !Object.hasOwn(FUNCTIONS, name.toUpperCase())) return null;
    if (outside(column, row) || outside(lastColumn, lastRow)) return null;
    range = Boolean(lastColumn);
    // Outside the brackets of a function Excel would spread a range over several cells.
    if (range && before !== '(f' && before !== ',') return null;
    output += name ? FUNCTIONS[name.toUpperCase()] + '(' : column ? reference(column, row) + (range ? ':' + reference(lastColumn, lastRow) : '') : token;
    before = name ? '(f' : token;
  }
  return output && !range ? output : null;
}
// Sheet names that Excel accepts, all different: at most 31 characters, without [ ] / \ ? * : and outer apostrophes.
export function sheetNames(names) {
  const taken = new Set();
  const cut = (text, length) => {
    if (text.length <= length) return text;
    const short = text.slice(0, length);
    return (/[\ud800-\udbff]$/.test(short) ? short.slice(0, -1) : short).trim();
  };
  const freeName = nameCounter({ write: (name, number) => cut(name, 31 - ` (${number})`.length) + ` (${number})` });
  return names.map(name => {
    const clean = String(name ?? '').normalize('NFC').replace(/[\p{Cc}\p{Cs}\ufffe\uffff]/gu, ' ').replaceAll('[', '(').replaceAll(']', ')').replace(/(?:(?<!\s)\s+)?[/\\?*:]+\s*/g, '-').trim();
    const base = cut(clean, 31).replace(/^'+|'+$/g, '').trim() || 'Sheet';
    // Excel keeps the name History for itself.
    const wanted = base.toLowerCase() === 'history' ? base + '_' : base;
    const result = taken.has(wanted.toLowerCase()) ? freeName(base, name => name === base || taken.has(name.toLowerCase()), base.toLowerCase()) : wanted;
    taken.add(result.toLowerCase());
    return result;
  });
}
// Excel reads _x0041_ as A.
const escapeText = text => text.replace(/_(?=x[\dA-Fa-f]{4}_)/g, '_x005F_');
// Writes an .xlsx file and returns its bytes. Each sheet is { name, headers, rows, marks }. Headers stay text. A cell of a
// row is text, which becomes a number, date, time, true, false or error where it says one, a value of such a type, or
// { formula, result, format } with a formula from excelFormula() and a number or text as its result. A number can have a
// number format, also without a formula. `marks` is what decimalMarks() gives for the sheet, if it comes from a file that
// has them.
export async function writeWorkbook(sheets) {
  // Reading also needs zip.js. It is loaded here too, so that a workbook can be opened after an export without a connection.
  const [{ default: ExcelJS }] = await Promise.all([import('exceljs'), import('@zip.js/zip.js').catch(() => {})]);
  const workbook = new ExcelJS.Workbook(), names = sheetNames(sheets.map(sheet => sheet.name));
  sheets.forEach(({ headers, rows, marks = '' }, index) => {
    const title = `"${sheets[index].name}"`;
    if (rows.length > 1048575) throw new Error(`Sheet ${title} has ${rows.length.toLocaleString('en')} rows. An Excel sheet holds 1,048,576 rows with the header.`);
    if (headers.length > 16384) throw new Error(`Sheet ${title} has ${headers.length.toLocaleString('en')} columns. An Excel sheet holds 16,384.`);
    const sheet = workbook.addWorksheet(names[index]);
    const text = (value, row) => {
      if (value.length > 32767) throw new Error(`Row ${row} of sheet ${title} has a cell with ${value.length.toLocaleString('en')} characters. An Excel cell holds 32,767.`);
      return escapeText(value);
    };
    const contentOf = cell => cell?.formula || cell?.format ? cell.result : cell;
    const shown = cell => { const value = contentOf(cell); return typeof value === 'string' ? value : ''; };
    // Whether 1,250 is 1250 or 1.25, and 3/5/2024 in March or in May, depends on the other cells of the column.
    const amounts = [], orders = [], columnOf = i => rows.map(row => shown(row[i]));
    for (const row of rows) for (let i = 0; i < Math.min(row.length, headers.length); i++) {
      const text = shown(row[i]);
      if (!amounts[i] && /[,(\u2212$€£¥₹]/.test(text)) amounts[i] = readColumn(columnOf(i), { marks });
      if (orders[i] === undefined && isInDigits(text)) orders[i] = dayOrder(columnOf(i).filter(isInDigits));
    }
    sheet.addRow(headers.map(header => text(String(header ?? ''), 1) || null));
    rows.forEach((row, r) => {
      const formats = [];
      const values = Array.from({ length: Math.min(row.length, headers.length) }, (_, i) => {
        const cell = row[i];
        const content = contentOf(cell);
        const read = text => { const found = excelCell(withPoint(text, marks), amounts[i]?.[r], orders[i]); return typeof found[0] === 'string' ? [text] : found; };
        const [value, format] = typeof content === 'string' ? read(content) : typeof content === 'number' ? [content, cell?.format || excelCell(String(content))[1]] : [content ?? null];
        if (format) formats.push([i + 1, format]);
        const plain = typeof value === 'string' ? text(value, r + 2) : value;
        return cell?.formula ? { formula: cell.formula, result: plain ?? undefined } : plain;
      });
      const added = sheet.addRow(values);
      for (const [column, format] of formats) added.getCell(column).numFmt = format;
    });
  });
  return workbook.xlsx.writeBuffer();
}
