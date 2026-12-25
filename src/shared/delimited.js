// Tables as text: CSV, TSV and what spreadsheets put on the clipboard. Finds the separator, reads and writes. No page access.

// Reads rows of cells. A cell in quotes can hold separators, line breaks and doubled quotes. A quote without a partner is
// part of the text. A blank line is a row without cells, and "" on its own line a row with one empty cell.
//   limit    stops after so many rows
//   pasted   for a copied block, in which "five" stars is a text with quotes: they count only around a whole cell
export function readDelimited(text, separator, { limit = Infinity, pasted = false } = {}) {
  const rows = [], plain = new RegExp(`[^${separator.replace(/[\\\]^-]/, '\\$&')}\\r\\n]*`, 'y');
  let row = [], at = 0;
  const quoted = () => {
    let end = text.indexOf('"', at + 1);
    while (end >= 0 && text[end + 1] === '"') end = text.indexOf('"', end + 2);
    if (end < 0 || pasted && ![separator, '\r', '\n', undefined].includes(text[end + 1])) return '';
    const cell = text.slice(at + 1, end).replaceAll('""', '"');
    at = end + 1;
    return cell;
  };
  while (at < text.length && rows.length < limit) {
    const start = at, cell = text[at] === '"' ? quoted() : '';
    plain.lastIndex = at;
    const [rest] = plain.exec(text);
    at += rest.length;
    row.push(rest ? cell + rest : cell);
    if (text[at] === separator) {
      at++;
      if (at < text.length) continue;
      row.push('');
    }
    rows.push(row.length === 1 && at === start ? [] : row);
    row = [];
    at += text.startsWith('\r\n', at) ? 2 : 1;
  }
  return rows;
}

// Rows of texts for a CSV or TSV file, which readDelimited() and other programs split into the same cells again. A table
// with one column has no separator of its own, so cells with one of the usual separators stand in quotes there.
export function writeDelimited(rows, separator = ',', width = 0) {
  const single = rows[0]?.length === 1, special = single ? /[",;|\t\r\n]/ : /["\r\n]/;
  const written = cell => special.test(cell) || cell.includes(separator) ? '"' + cell.replaceAll('"', '""') + '"' : cell;
  return rows.map(row => single && !row[0] ? '""' : row.map(written).join(separator) + separator.repeat(Math.max(0, width - Math.max(1, row.length)))).join('\n');
}

// Excel writes a first line such as sep=; into some files. A letter or a digit there is no separator but part of the text.
const NAMED = /^sep=([^\p{L}\p{N}\u{10000}-\u{10ffff}"\r\n])(?:\r\n?|\n)/iu;
// The separator that such a line names, and the text after it. Without one, the separator is '' and the text the same.
export function namedSeparator(text) {
  const [line, separator] = NAMED.exec(text) || ['', ''];
  return { separator, text: text.slice(line.length) };
}
// The separator of a file: it is in the first row and gives most of the other rows the same number of cells. Where the
// comma and another one do that, commas in numbers and in front of spaces, as in 1,50 and Smith, Ann, do not count.
export function findSeparator(text) {
  const sample = text.slice(0, 65536), found = [];
  for (const separator of ['\t', ',', ';', '|']) {
    const rows = readDelimited(sample, separator, { limit: 100 }).filter(row => row.length);
    if (sample.length < text.length && rows.length > 1 && rows.length < 100) rows.pop(); // it may be cut off
    const width = rows[0]?.length ?? 0;
    if (width > 1) found.push({ separator, share: rows.filter(row => row.length === width).length / rows.length, weak: separator === ',' && !/,/.test(sample.replace(/(?<=\d),(?=\d)|,(?=\s)/g, '')) });
  }
  return found.sort((a, b) => a.weak - b.weak || b.share - a.share)[0]?.separator ?? ',';
}
// Reads a file: { rows, separator }. Without `separator` it is found. Blank lines stay between rows, but not at the start
// and at the end.
export function readSeparated(text, separator = '') {
  const { separator: named, text: source } = namedSeparator(text), used = separator || named || findSeparator(source);
  const rows = readDelimited(source, used);
  return { rows: withoutOuterBlanks(rows, row => !row.length), separator: used };
}
// The Papa reader takes only one kind of line end. In a file with several, such as one that two programs have written,
// every row ends with \n afterwards. Cells in quotes stay as they are.
export function evenLineEnds(text) {
  const kinds = [/\r\n/, /(?<!\r)\n/, /\r(?!\n)/].filter(kind => kind.test(text));
  return kinds.length < 2 ? text : text.replace(/(?<=^|[,;|\t\r\n])"[^"]*(?:""[^"]*)*"(?=[,;|\t\r\n]|$)|\r\n?/g, found => found[0] === '"' ? found : '\n');
}
// Leaves out blank rows at the start and at the end.
export function withoutOuterBlanks(rows, isBlank = row => row.every(cell => cell === '')) {
  const first = rows.findIndex(row => !isBlank(row));
  return first < 0 ? [] : rows.slice(first, rows.findLastIndex(row => !isBlank(row)) + 1);
}
