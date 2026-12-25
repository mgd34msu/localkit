// The formulas of Data Studio: reads them, calculates the cells of a sheet and moves references with their cells.
// A formula knows + - * / and brackets, SUM, AVERAGE (or AVG), MIN, MAX, COUNT and COUNTA, cells such as B2 or $B$2 and
// ranges such as A1:C9. Blanks, text and errors count as they do in a spreadsheet. No page access, so Node can test it.
//
// A cell or a result is one of these:
//   null                      an empty cell
//   12.5                      a number, also from cells such as 1,200 or $50 or 12% (which is 0.12)
//   'text'
//   { kind, text, number }    kind 'date' and 'time' count as days, as in Excel. `iso` is the same as SQL writes it, and
//                             with `loose` an Excel file holds it as text. 'code' is text with digits, such as 007: it is
//                             shown as written and counts as a number. 'boolean' is true or false
//   { kind: 'error', text }   such as #DIV/0!
import { dayOrder, isInDigits, readMoment } from './dates.js';
import { extent, readColumn, readNumber, sumNumbers, withMarks, withPoint } from './numbers.js';
import { clock, excelCell, shownNumber as inFormat } from './sheets.js';

const DAY = 86400, FIRST_DAY = -693593, LAST_DAY = 2958465; // 0001-01-01 and 9999-12-31, counted as Excel does
const EXCEL_DAY = 61; // 1900-03-01. An Excel file cannot hold earlier days
const LAST_ROW = 1048575, LAST_COLUMN = 16383; // a range that ends here means the whole column or row

const error = text => ({ kind: 'error', text });
const DIVIDED = error('#DIV/0!'), NO_NUMBER = error('#VALUE!'), DELETED = error('#REF!'), CIRCULAR = error('#CYCLE!'), TOO_LARGE = error('#NUM!');
export const ERROR_NOTES = {
  '#DIV/0!': 'it divides by zero or by an empty cell',
  '#VALUE!': 'it calculates with a cell that holds text',
  '#REF!': 'it uses a cell that was deleted',
  '#CYCLE!': 'it depends on its own result',
  '#NUM!': 'the number is too large',
};

export const columnName = index => { let name = ''; for (let i = index + 1; i > 0; i = Math.floor((i - 1) / 26)) name = String.fromCharCode(65 + (i - 1) % 26) + name; return name; };
export const columnIndex = name => [...name.toUpperCase()].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;

// ---- Reading formulas

const FUNCTIONS = { SUM: 'SUM', AVG: 'AVERAGE', AVERAGE: 'AVERAGE', MIN: 'MIN', MAX: 'MAX', COUNT: 'COUNT', COUNTA: 'COUNTA' };
const CELL = '(\\$?)([A-Za-z]{1,3})(\\$?)(0*[1-9]\\d{0,6})';
const TOKEN = new RegExp(`\\s*(?:([A-Za-z]+)\\s*\\(|${CELL}(?::${CELL})?(?![\\w(.:])|(#REF!)|(\\d*\\.?\\d+)(?![\\w.])|([-+*/(),]))`, 'y');

// The steps of a formula in the order in which they are calculated: values go on a stack, functions and operators take
// theirs from it. `areas` are the ranges and cells, with their place in the text.
function parse(text) {
  const source = text.slice(1).trimEnd(), steps = [], areas = [];
  let token = null, at = 0;
  const next = () => {
    TOKEN.lastIndex = at;
    if (!source.slice(at).trim()) { token = {}; return; }
    const match = TOKEN.exec(source);
    if (!match) throw new Error('This is not a formula.');
    const [all, name, , c1, , r1, , c2, , r2, deleted, number, sign] = match;
    at += all.length;
    token = { name, deleted, number, sign };
    if (!c1) return;
    const columns = [c1, c2 || c1].map(columnIndex), lines = [r1, r2 || r1].map(line => Number(line) - 1);
    token.area = { marks: match.slice(2, 10), range: Boolean(c2), start: at - all.trimStart().length + 1, end: at + 1, left: Math.min(...columns), right: Math.max(...columns), top: Math.min(...lines), bottom: Math.max(...lines) };
  };
  const take = sign => { if (token.sign !== sign) return false; next(); return true; };
  const sum = () => {
    product();
    for (let sign = token.sign; sign === '+' || sign === '-'; sign = token.sign) { next(); product(); steps.push({ operator: sign }); }
  };
  const product = () => {
    factor();
    for (let sign = token.sign; sign === '*' || sign === '/'; sign = token.sign) { next(); factor(); steps.push({ operator: sign }); }
  };
  const factor = () => {
    // Each minus sign is a step of its own: two of them turn text into an error and true into 1.
    let minus = 0;
    while (token.sign === '-' || token.sign === '+') { if (token.sign === '-') minus++; next(); }
    const { name, area, deleted, number } = token;
    if (name) {
      const known = Object.hasOwn(FUNCTIONS, name.toUpperCase()) && FUNCTIONS[name.toUpperCase()];
      if (!known) throw new Error('This function is not known.');
      next();
      let count = 0;
      do {
        const first = steps.length;
        sum();
        count++;
        // A cell or a range is counted cell by cell, so that blanks and text in it are left out.
        if (steps.length === first + 1 && steps[first].area) steps[first] = { area: steps[first].area, whole: true };
      } while (take(','));
      if (!take(')')) throw new Error('A bracket is missing.');
      steps.push({ name: known, count });
    } else if (take('(')) {
      sum();
      if (!take(')')) throw new Error('A bracket is missing.');
    } else if (area || deleted || number) {
      next();
      if (area) areas.push(area);
      steps.push(area ? { area } : { value: deleted ? DELETED : Number(number) });
    } else throw new Error('A value is missing.');
    for (; minus > 0; minus--) steps.push({ operator: 'negative' });
  };
  next();
  sum();
  if (Object.keys(token).length) throw new Error('Something follows the formula.');
  return { steps, areas };
}
const known = new Map();
// The formula in a cell, or null for every other text, also when it starts with =.
export function readFormula(text) {
  if (!text.startsWith('=')) return null;
  let formula = known.get(text);
  if (formula === undefined) {
    try { formula = parse(text); } catch { formula = null; }
    if (known.size > 200000) known.clear();
    known.set(text, formula);
  }
  return formula;
}

// ---- Formulas from Excel files

// Whether a formula gives what the file says. Excel stores 15 to 17 digits of a result.
function isSame(saved, value) {
  if (saved?.kind === 'error' || value?.kind === 'error') return saved?.kind === value?.kind && saved.text === value.text;
  const a = numberIn(saved), b = numberIn(value), days = found => found?.kind === 'date' || found?.kind === 'time' ? found.kind : '';
  if (a === null || b === null) return a === b && showValue(saved) === showValue(value);
  return days(saved) === days(value) && Math.abs(a - b) <= Math.max(1e-12, 1e-9 * Math.max(Math.abs(a), Math.abs(b)));
}
/**
 * Puts the formulas of an Excel sheet in the place of their results. `rows` are the rows of texts below the header,
 * `formulas` is what readWorkbook() gives, and `up` counts the rows of the file above `rows`. A formula stays only when it
 * is known here and gives the saved result, so that no number changes by opening a file. The others leave their result.
 * Returns { rows, fixed, empty, formats }: the number of formulas that became values, and of those that had none. `formats`,
 * when there are any, has the number formats of the formulas that stay: formats[row][column]. Rows with the same formats
 * share one object.
 */
export function takeFormulas(rows, formulas, up) {
  if (!formulas.length) return { rows, fixed: 0, empty: 0 };
  const width = extent([1, ...rows.map(row => row.length)])[1], next = rows.map(row => [...row]);
  let fixed = 0, empty = 0;
  const drop = ({ r, c, computed }) => { if (computed) { fixed++; if (c < next[r - up]?.length) next[r - up][c] = rows[r - up][c]; } else { empty++; if (c < next[r - up]?.length) next[r - up][c] = ''; } };
  const known = formulas.filter(formula => {
    const { r, c, text } = formula, at = r - up, found = at >= 0 && at < rows.length && readFormula(text);
    const moved = found ? moveReferences(text, { rows: (first, last) => last < up ? null : [Math.max(first, up) - up, last - up] }) : '';
    if (!found || !text.includes('#REF!') && moved.includes('#REF!')) { drop(formula); return false; }
    if (!formula.computed) next[at][c] = '';
    formula.moved = moved;
    return true;
  });
  // Until here `next` holds the results of the file, from which each formula is calculated.
  const own = createCalculator(next, width), isRight = ({ r, c, computed, moved }) => !computed || isSame(own.value(r - up, c), own.given(moved, r - up, c));
  const kept = new Set(known.filter(isRight));
  for (const formula of known) if (kept.has(formula)) next[formula.r - up][formula.c] = formula.moved; else drop(formula);
  // Excel can be told to calculate formulas that depend on their own result.
  const all = createCalculator(next, width);
  [...kept].filter(({ r, c, computed }) => computed && all.value(r - up, c)?.text === CIRCULAR.text).forEach(formula => { kept.delete(formula); drop(formula); });
  const formats = [], shared = new Map();
  for (const { r, c, format } of kept) if (format) (formats[r - up] ??= {})[c] = format;
  formats.forEach((own, r) => { const key = JSON.stringify(own); if (!shared.has(key)) shared.set(key, own); formats[r] = shared.get(key); });
  return { rows: next, fixed, empty, ...formats.length && { formats: Array.from(formats) } };
}

// ---- Moving references

// How rows or columns move, for moveReferences(). They give the new [first, last] of a range, or null if nothing is left.
//   removing([2, 5])     rows 2 and 5 are deleted; the list must be in ascending order
//   reordering(order)    the rows are sorted: row order[i] is now row i
export const removing = removed => {
  const before = index => { let low = 0, high = removed.length; while (low < high) { const middle = (low + high) >> 1; if (removed[middle] < index) low = middle + 1; else high = middle; } return low; };
  return (first, last) => { const from = first - before(first), to = last - before(last + 1); return to < from ? null : [from, to]; };
};
// Which rows or columns stay when a clean-up removes the ones that nobody needs: `kept`, in ascending order, and besides
// them what a formula that stays would lose completely, so that no result turns into #REF!. Of a range one is enough.
// For columns, `columns` is how many there are, or true when the longest row has them all.
export function keepUsed(rows, kept, { columns = false } = {}) {
  const stays = new Set(kept), count = columns ? rows.reduce((most, row) => Math.max(most, row.length), Number(columns)) : rows.length, ranges = [];
  const read = text => { for (const area of readFormula(String(text ?? ''))?.areas ?? []) {
    const [first, last] = columns ? [area.left, area.right] : [area.top, area.bottom];
    if (first >= count) continue;
    if (first < last) ranges.push([first, Math.min(last, count - 1)]); else keep(first);
  } };
  const waiting = columns ? [] : [...kept], keep = index => { if (!stays.has(index)) { stays.add(index); waiting.push(index); } };
  const readAll = () => { while (waiting.length) { const index = waiting.pop(); if (columns) for (const row of rows) read(row[index]); else rows[index].forEach(read); } };
  if (columns) for (const row of rows) for (const c of kept) read(row[c]);
  for (let size = -1; size < stays.size;) {
    readAll();
    size = stays.size;
    const before = new Uint32Array(count + 1);
    for (let i = 0; i < count; i++) before[i + 1] = before[i] + (stays.has(i) ? 1 : 0);
    let newest = -1;
    for (const [first, last] of ranges.sort((a, b) => a[1] - b[1])) if (before[last + 1] === before[first] && newest < first) keep(newest = last);
  }
  return [...stays].sort((a, b) => a - b);
}
// Like LibreOffice with "Update references when sorting range of cells": a cell, and a range within one row, stay with
// their row, so that every such formula keeps its result. A range over several rows stays where it is.
export const reordering = order => {
  const places = [];
  order.forEach((from, to) => { places[from] = to; });
  return (first, last) => first === last ? [places[first] ?? first, places[first] ?? first] : [first, last];
};
function moveEnds(move, first, last, edge) {
  const moved = move ? move(first, last) : [first, last];
  return moved && last === edge && first < last ? [moved[0], edge] : moved;
}
// The text of a cell after rows and columns have moved: =A1*B5 is =A1*B4 when row 3 is deleted, and =A1*#REF! when row 5 is.
export function moveReferences(text, { rows, columns }) {
  const formula = readFormula(text);
  if (!formula?.areas.length) return text;
  let output = '', copied = 0;
  for (const { marks: [column1, , row1, , column2, , row2], range, start, end, ...area } of formula.areas) {
    const across = moveEnds(columns, area.left, area.right, LAST_COLUMN), down = moveEnds(rows, area.top, area.bottom, LAST_ROW);
    if (across?.[0] === area.left && across[1] === area.right && down?.[0] === area.top && down[1] === area.bottom) continue;
    output += text.slice(copied, start) + (!across || !down ? '#REF!' : column1 + columnName(across[0]) + row1 + (down[0] + 1) + (range ? ':' + column2 + columnName(across[1]) + row2 + (down[1] + 1) : ''));
    copied = end;
  }
  return output + text.slice(copied);
}

// ---- Values

// The number that a value counts as, 0 for an empty cell and undefined for text and errors.
const amountOf = value => value === null ? 0 : typeof value === 'object' ? value.number : typeof value === 'number' ? value : undefined;
// The number in a cell, or null when it is empty, text, true, false or an error.
export const numberIn = value => typeof value === 'number' ? value : value?.kind === 'boolean' ? null : value?.number ?? null;
const shownNumber = value => String(Number(value.toPrecision(15)));
// What a cell shows. Numbers have 15 digits, like in a spreadsheet, which hides the rounding of 0.1+0.2.
export const showValue = value => value === null ? '' : typeof value === 'number' ? shownNumber(value) : typeof value === 'string' ? value : value.text;
// A number for a narrow cell. When its text has no room, it gets fewer digits, and an exponent where the zeros or the digits
// in front of the point would not leave six of them: 4.28571429e-7 for 4.28571428571429e-7. `fits` says whether a text has room.
export function fitNumber(value, fits) {
  const all = shownNumber(value), whole = Number(value.toExponential().split('e')[1]) + 1;
  if (fits(all)) return all;
  for (let digits = 14; digits >= Math.max(whole, 6); digits--) {
    const text = String(Number(value.toPrecision(digits)));
    if (!text.includes('e') && fits(text)) return text;
  }
  let text = all;
  for (let digits = 14; digits > 0 && !fits(text); digits--) text = value.toExponential(digits - 1).replace(/(?:\.|(?<![.0]))0*e/, 'e');
  return text;
}

// The milliseconds of a time. Those of a mean, such as a third of a second, are left out.
const wholeTime = seconds => { const thousandths = Math.round(seconds * 1000); return Math.abs(seconds * 1000 - thousandths) < .01 ? thousandths : Math.round(seconds) * 1000; };
const fractionOf = thousandths => thousandths % 1000 ? '.' + String(thousandths % 1000).padStart(3, '0').replace(/(?<!0)0+$/, '') : '';
const dateValue = number => {
  if (number < FIRST_DAY || number >= LAST_DAY + 1) return number;
  const date = new Date(wholeTime((number - 25569) * DAY)), [day, time] = date.toISOString().slice(0, 19).split('T'), fraction = fractionOf(date.getUTCMilliseconds());
  const text = time === '00:00:00' && !fraction ? day : `${day} ${fraction ? time + fraction : time.replace(/:00$/, '')}`;
  return { kind: 'date', number, text, iso: fullTime(text), ...number < EXCEL_DAY && { loose: true } };
};
const timeValue = number => {
  const thousandths = wholeTime(Math.abs(number) * DAY), text = (number < 0 && thousandths ? '-' : '') + clock(Math.floor(thousandths / 1000), false, fractionOf(thousandths));
  return { kind: 'time', number, text, iso: fullTime(text) };
};
// 09:30 as 09:30:00.
const fullTime = text => /^[^:]*:\d\d$/.test(text) ? text + ':00' : text;
// A number as a date, a time or itself.
export const asKind = (number, kind) => kind === 'date' ? dateValue(number) : kind === 'time' ? timeValue(number) : number;

const PLAIN = /^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/, MARKED = /[,(\u2212$€£¥₹]/;
// `amount` is the number in a cell with a comma, a bracket or a currency sign, and `dayFirst` says how 3/5/2024 is read.
function readCell(text, amount, dayFirst = null) {
  if (text === '') return null;
  if (PLAIN.test(text)) return Number(text);
  if (!/\d/.test(text) && !/^(?:true|false|#.*)$/i.test(text)) return text;
  const moment = readMoment(text, dayFirst);
  if (moment) return { kind: moment.kind, number: moment.number, text, iso: moment.iso, ...!moment.format && { loose: true } };
  const [value] = excelCell(text, amount);
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return { kind: 'boolean', number: Number(value), text };
  if (value?.error) return error(text);
  const number = text.includes(',') ? amount ?? null : readNumber(text, { formatted: true });
  return number === null ? text : { kind: 'code', number, text };
}

// The numbers of a column for sortedIndexes(). For it, text is null and an error undefined.
export const sortNumbers = values => values.map(value => value?.kind === 'error' ? undefined : numberIn(value));

// ---- Calculating

// 0.3-0.2-0.1 is 0 and not -2.8e-17: a difference that is only the rounding of its parts counts as nothing.
function add(a, b) {
  const sum = a + b;
  return Math.abs(sum) < Math.abs(a) * 2 ** -48 && !(Number.isSafeInteger(a) && Number.isSafeInteger(b)) ? 0 : sum;
}
function total(numbers) {
  const values = numbers.filter(Boolean), last = values.pop() ?? 0;
  return add(Number(sumNumbers(values)), last);
}
function calculate(operator, a, b) {
  if (a?.kind === 'error') return a;
  if (b?.kind === 'error') return b;
  const x = amountOf(a), y = amountOf(b);
  if (x === undefined || y === undefined) return NO_NUMBER;
  if (operator === '/' && y === 0) return DIVIDED;
  const number = operator === '+' ? add(x, y) : operator === '-' ? add(x, -y) : operator === '*' ? x * y : x / y;
  if (!Number.isFinite(number)) return TOO_LARGE;
  const days = [a, b].filter(value => value?.kind === 'date').length, times = [a, b].some(value => value?.kind === 'time');
  if (days === 2 && operator === '-') {
    // Dates have few digits left for the time of day, so their difference is taken in whole seconds.
    const seconds = Math.round(number * DAY);
    return Math.abs(number * DAY - seconds) < 1e-4 ? seconds / DAY : number;
  }
  if (operator === '*' || operator === '/' || days === 2 || b?.kind === 'date' && operator === '-') return number;
  return asKind(number, days ? 'date' : times ? 'time' : '');
}

// A number in the format of its cell with all its digits, or null when the format shows more than a number, such as 5 kg.
const inFormats = new Map(); // format -> number -> text
function formatted(value, format) {
  const known = inFormats.get(format) ?? inFormats.set(format, new Map()).get(format);
  let text = known.get(value);
  if (text === undefined) {
    const shown = inFormat(Number(value.toPrecision(15)), format);
    text = typeof shown === 'string' ? shown : null;
    if (known.size > 200000) known.clear();
    known.set(value, text);
  }
  return text;
}

// Calculates the cells of a sheet, each once. `rows` are lists of texts that must not change: after an edit, call
// edited(newRows, row, column, formats), and make a new calculator after rows or columns have moved.
//   value(row, column)      what the cell holds or its formula gives, see the top of this file
//   given(text, row, column)   what a formula would give in that cell
//   shown(row, column)      the text to show
//   write(value)            a number or another value as this sheet shows it
//   exact(row, column)      the text for other programs: numbers with 15 digits, and whole numbers with all digits up to 2^53
//   column(column)          the values of a column
//   isFormula(row, column)
//   countsCodes(row, column)   whether a formula counts a cell such as 007 or 1850-05-01, which is text in an Excel file
// `marks` is what decimalMarks() gives for a sheet from a file. With it results are written like the cells: 3,125. `formats` is
// what takeFormulas() gives. A result that is a number is shown in it, with all its digits: $4.50 for 4.5. After edited()
// the formats are those that it was given.
export function createCalculator(rows, width, marks = '', formats) {
  let columns = [], results = [], counted = new Set();
  const textAt = (r, c) => String(rows[r]?.[c] ?? '');

  const cellValue = (text, amount, dayFirst) => {
    const plain = withPoint(text, marks), value = readCell(plain, amount, dayFirst);
    return plain === text || value === null || typeof value === 'number' ? value : typeof value === 'string' ? text : { ...value, text };
  };
  const orderOf = texts => texts.length ? dayOrder(texts) : null;
  // The values of the cells without a formula. In the place of the others are the formulas.
  function readCells(c) {
    const values = new Array(rows.length), formulas = [], marked = [], dates = [];
    for (let r = 0; r < rows.length; r++) {
      const text = textAt(r, c), formula = text.startsWith('=') ? readFormula(text) : null;
      if (formula) { values[r] = formula; formulas.push(r); }
      else if (isInDigits(text)) dates.push(r);
      else if (MARKED.test(text)) marked.push(r);
      else values[r] = cellValue(text);
    }
    // Whether 1,250 is 1250 or 1.25, and 3/5/2024 in March or in May, depends on the other cells of the column.
    const amounts = readColumn(marked.map(r => textAt(r, c)), { marks }), dayFirst = orderOf(dates.map(r => textAt(r, c)));
    marked.forEach((r, i) => { values[r] = cellValue(textAt(r, c), amounts[i]); });
    for (const r of dates) values[r] = cellValue(textAt(r, c), undefined, dayFirst);
    return { values, formulas, dayFirst };
  }
  // In a sheet with one cell far to the right, thousands of columns are blank. They share one list.
  let used = null, blank = null;
  const isBlank = c => {
    if (!used) { used = new Set(); for (const row of rows) for (let i = 0; i < row.length; i++) if (row[i] !== '') used.add(i); }
    return !used.has(c);
  };
  const cells = c => columns[c] ??= isBlank(c) ? blank ??= readCells(c) : readCells(c);
  const valueAt = (r, c) => {
    if (r < 0 || r >= rows.length || c < 0 || c >= width) return null;
    const value = cells(c).values[r];
    return value?.steps ? results[c]?.[r] ?? solve(r, c) : value;
  };
  // Where a formula needs one value, a range stands for its cell in the same row or column.
  const single = (area, r, c) => {
    const { left, right, top, bottom } = area;
    if (!area.range || left === right && top === bottom) return [top, left];
    if (left === right && r >= top && r <= bottom) return [r, left];
    return top === bottom && c >= left && c <= right ? [top, c] : null;
  };

  // The cells with a formula that a formula uses.
  function* needs({ steps }, r, c) {
    for (const { area, whole } of steps) {
      if (!area) continue;
      if (!whole) {
        const cell = single(area, r, c);
        if (cell && cell[0] < rows.length && cell[1] < width && cells(cell[1]).values[cell[0]]?.steps) yield cell;
        continue;
      }
      for (let column = area.left; column <= area.right && column < width; column++) {
        const { formulas } = cells(column);
        let low = 0, high = formulas.length;
        while (low < high) { const middle = (low + high) >> 1; if (formulas[middle] < area.top) low = middle + 1; else high = middle; }
        for (; low < formulas.length && formulas[low] <= area.bottom; low++) yield [formulas[low], column];
      }
    }
  }

  // Calculates a cell after all cells that it needs, without recursion because a chain can go through every row. Cells
  // that need each other in a circle are found with Tarjan's algorithm.
  function solve(row, column) {
    const path = [], waiting = [], open = new Map(), keyOf = (r, c) => c * rows.length + r;
    let count = 0;
    const enter = (r, c) => {
      const own = { r, c, order: count, low: count, place: waiting.length, circular: false, formula: cells(c).values[r] };
      count++;
      own.needs = needs(own.formula, r, c);
      open.set(keyOf(r, c), own);
      path.push(own);
      waiting.push(own);
    };
    enter(row, column);
    while (path.length) {
      const cell = path.at(-1);
      let entered = false;
      for (let step = cell.needs.next(); !step.done; step = cell.needs.next()) {
        const [r, c] = step.value;
        if (results[c]?.[r] !== undefined) continue;
        const other = open.get(keyOf(r, c));
        if (!other) { enter(r, c); entered = true; break; }
        cell.low = Math.min(cell.low, other.order);
        if (other === cell) cell.circular = true;
      }
      if (entered) continue;
      path.pop();
      if (path.length) path.at(-1).low = Math.min(path.at(-1).low, cell.low);
      if (cell.low !== cell.order) continue;
      const circle = waiting.splice(cell.place);
      for (const { r, c, formula, circular } of circle) {
        const result = circular || circle.length > 1 ? CIRCULAR : run(formula, r, c);
        (results[c] ??= new Array(rows.length))[r] = result;
      }
    }
    return results[column][row];
  }

  function run({ steps }, r, c) {
    const stack = [], hasCode = () => counted.add(c * rows.length + r);
    for (const step of steps) {
      if (step.name) stack.push(callFunction(step.name, stack.splice(-step.count), hasCode));
      else if (step.operator) {
        const b = stack.pop(), a = step.operator === 'negative' ? 0 : stack.pop();
        if (a?.loose || b?.loose) hasCode();
        stack.push(calculate(step.operator === 'negative' ? '-' : step.operator, a, b));
      }
      else if (step.whole) stack.push(step);
      else if (step.area) { const cell = single(step.area, r, c); stack.push(cell ? valueAt(...cell) : NO_NUMBER); }
      else stack.push(step.value);
    }
    return stack[0] ?? 0;
  }

  function callFunction(name, values, hasCode) {
    const numbers = [];
    let filled = 0, kind = '', failed = null;
    const take = (value, written) => {
      if (value === null) return;
      filled++;
      if (typeof value === 'number') { numbers.push(value); kind = 'number'; return; }
      if (value.kind === 'error') { failed ??= value; return; }
      const number = written ? amountOf(value) : numberIn(value);
      if (number === null) return;
      if (number === undefined) { failed ??= NO_NUMBER; return; }
      if ((value.kind === 'code' || value.loose) && name !== 'COUNTA') hasCode();
      kind = !kind || kind === value.kind ? value.kind : 'number';
      numbers.push(number);
    };
    for (const value of values) {
      if (!value?.whole) { take(value, true); continue; }
      const { left, right, top, bottom } = value.area;
      for (let c = left; c <= right && c < width; c++) {
        const own = cells(c), { values: list, formulas } = own, end = Math.min(bottom, rows.length - 1);
        if (own === blank) continue;
        if (formulas.length) for (let r = top; r <= end; r++) take(valueAt(r, c), false);
        else for (let r = top; r <= end; r++) take(list[r], false);
      }
    }
    if (name === 'COUNT') return numbers.length;
    if (name === 'COUNTA') return filled;
    if (failed) return failed;
    if (name === 'AVERAGE' && !numbers.length) return DIVIDED;
    if (name === 'MIN' || name === 'MAX') return numbers.length ? asKind(extent(numbers)[name === 'MIN' ? 0 : 1], kind) : 0;
    const sum = total(numbers), number = name === 'SUM' ? sum : sum / numbers.length;
    return !Number.isFinite(number) ? TOO_LARGE : name === 'SUM' && kind === 'date' ? number : asKind(number, kind);
  }

  const isFormula = (r, c) => readFormula(textAt(r, c)) !== null, write = value => typeof value === 'number' ? withMarks(showValue(value), marks) : showValue(value);
  const shownResult = (r, c) => {
    const value = valueAt(r, c), format = formats?.[r]?.[c];
    return (format && typeof value === 'number' ? formatted(value, format) : null) ?? write(value);
  };
  return {
    value: valueAt,
    given: (text, r, c) => run(readFormula(text), r, c),
    write,
    isFormula,
    shown: (r, c) => isFormula(r, c) ? shownResult(r, c) : textAt(r, c),
    exact(r, c) {
      if (!isFormula(r, c)) return textAt(r, c);
      const value = valueAt(r, c);
      return Number.isSafeInteger(value) ? String(value) : write(value);
    },
    column(c) { const { values, formulas } = cells(c); return formulas.length ? values.map((_, r) => valueAt(r, c)) : values; },
    countsCodes(r, c) { valueAt(r, c); return counted.has(c * rows.length + r); },
    edited(newRows, r, c, newFormats) {
      const before = textAt(r, c);
      rows = newRows;
      formats = newFormats;
      results = [];
      counted = new Set();
      if (used && isBlank(c)) { delete columns[c]; used.add(c); return; }
      const text = textAt(r, c), own = columns[c];
      if (!own) return;
      // Such a cell can change how the others are read.
      if (MARKED.test(before) || MARKED.test(text)) { delete columns[c]; return; }
      if ((isInDigits(before) || isInDigits(text)) && orderOf(rows.map(row => String(row[c] ?? '')).filter(isInDigits)) !== own.dayFirst) { delete columns[c]; return; }
      const formula = readFormula(text), wasFormula = Boolean(own.values[r]?.steps);
      own.values[r] = formula ?? cellValue(text, undefined, own.dayFirst);
      if (Boolean(formula) !== wasFormula) own.formulas = formula ? [...own.formulas, r].sort((a, b) => a - b) : own.formulas.filter(row => row !== r);
    },
  };
}
