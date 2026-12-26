// Configuration files as text: JSON with comments, YAML, TOML and INI. Formatting keeps comments and the way values
// are written. No page access.
import { ExactNumber, exactNumber, isNested, mapNumbers, parseJSON, parseYAMLDocuments, readYAMLStream, shortInteger, stringifyJSON } from './numbers.js';
import { emptyObject, objectFrom } from './key-order.js';
import { MERGE_LOOP } from './yaml-keys.js';
import { dayExists } from '../tools/schema.js';

export const listNames = (names, limit = 8) => names.slice(0, limit).join(', ') + (names.length > limit ? ` and ${names.length - limit} more` : '');
const comments = count => `${count} ${count === 1 ? 'comment was' : 'comments were'}`;
// Says how many comments were lost in a format that has none.
export const commentNote = (count, format) => count ? `${format} has no comments, so ${comments(count)} left out.` : '';
export const joinNotes = (...notes) => notes.filter(Boolean).join(' ') || undefined;
const indented = depth => '  '.repeat(depth);

// --- JSON with comments and trailing commas ---

function readJSONC(source) {
  const tokens = [], pieces = [];
  const gap = /[ \t\r\n]+/y, line = /\/\/[^\n]*/y, block = /\/\*[^]*?\*\//y, word = /"[^"\\\n]*(?:\\[^][^"\\\n]*)*"|"[^]*|[^\s{}[\],:"/]+|[^]/y;
  // A quotation mark without a second one is an error, so the rest is one word.
  const read = pattern => { pattern.lastIndex = at; return pattern.exec(source)?.[0]; };
  let at = 0, last, comma, afterComma, carried = 0;
  while (at < source.length) {
    const space = read(gap) || '', breaks = carried + space.split('\n').length - 1;
    at += space.length;
    pieces.push(space);
    if (at === source.length) break;
    const comment = read(line) ?? read(block);
    if (comment === undefined && source.startsWith('/*', at)) throw new Error('Unterminated block comment.');
    const text = comment ?? read(word);
    // Commas are left out below, so a line break in front of one counts for the next token.
    carried = text === ',' ? breaks : 0;
    at += text.length;
    tokens.push({ text: text.trimEnd(), comment: comment !== undefined, line: text.startsWith('//'), fresh: breaks > 0 || !tokens.length, blank: breaks > 1, afterComma });
    // Comments and trailing commas become blanks, so that error messages give the right position.
    pieces.push(comment === undefined ? text : text.replace(/[^\r\n]/g, ' '));
    if (comment !== undefined) continue;
    if (/^[}\]]$/.test(text) && comma) pieces[comma] = ' ';
    comma = text === ',' && last && !/^[{[,:]$/.test(last) ? pieces.length - 1 : 0;
    afterComma = text === ',';
    last = text;
  }
  parseJSON(pieces.join(''), { exact: true });
  return tokens.filter(token => token.text !== ',');
}
// Formats with two spaces per level. Comments, and blank lines next to them, stay. Trailing commas go.
// { minify: true } writes one line without comments. Returns the text and the number of comments that were removed.
export function formatJSONC(source, { minify = false } = {}) {
  const tokens = readJSONC(source.replace(/^\ufeff/, ''));
  let at = 0;
  const next = () => tokens[at];
  if (minify) {
    const kept = tokens.filter(token => !token.comment);
    const text = kept.map(({ text }, i) => (i && !/^[}\]:]$/.test(text) && !/^[{[:]$/.test(kept[i - 1].text) ? ',' : '') + text).join('');
    return { text, removed: tokens.length - kept.length };
  }
  // A block comment whose lines all start with * moves with its place. Others stay as they are.
  const shown = (text, depth) => {
    const rows = text.split(/\r?\n/);
    return rows.slice(1).every(row => /^\s*\*/.test(row)) ? rows.map((row, i) => i ? indented(depth) + ' ' + row.trim() : row).join('\n') : rows.join('\n');
  };
  // Comments between a name and its value.
  const between = depth => {
    let output = '';
    for (; next().comment; at++) output += (/\n *$/.test(output) ? '' : ' ') + shown(next().text, depth) + (next().line ? '\n' + indented(depth) : '');
    return output;
  };
  const closes = token => /^[}\]]$/.test(token.text);
  // True for a comment that stands in front of an item on the same line.
  const leads = i => {
    do i++; while (tokens[i]?.comment && !tokens[i].fresh);
    return Boolean(tokens[i]) && !tokens[i].fresh && !closes(tokens[i]);
  };
  // Reads items up to the closing bracket, or to the end of the text. Each item and each comment gets a line.
  function rows(depth, inObject) {
    const list = [];
    let lead = '', head = '', gap = false;
    const add = (text, item) => {
      const near = list.at(-1);
      list.push({ text, item, tail: '', blank: Boolean(near && gap && !(item && near.item && !lead)) });
      lead = '';
      gap = false;
    };
    for (; at < tokens.length && !closes(next()); ) {
      const token = tokens[at++];
      gap ||= token.blank;
      if (token.comment) {
        const text = shown(token.text, depth), near = list.at(-1);
        if (!token.fresh && near?.item && !lead && (!token.afterComma || !leads(at - 1))) near.tail += ' ' + text;
        else if (!token.fresh && !near && !lead && !leads(at - 1) && next()?.fresh) head += ' ' + text;
        else if (leads(at - 1)) lead += text + ' ';
        else add(text, false);
        continue;
      }
      let text = token.text;
      if (inObject) {
        text += between(depth) + ':';
        at++;
        text += between(depth);
        if (!/\n *$/.test(text)) text += ' ';
        text += value(tokens[at++], depth);
      } else text = value(token, depth);
      add(lead + text, true);
    }
    return { list, head };
  }
  function value({ text }, depth) {
    if (text !== '{' && text !== '[') return text;
    const { list, head } = rows(depth + 1, text === '{'), close = tokens[at++].text;
    if (!list.length && !head) return text + close;
    return text + head + '\n' + written(list, depth + 1, ',') + indented(depth) + close;
  }
  function written(list, depth, separator) {
    const last = list.findLastIndex(row => row.item);
    return list.map((row, i) => (row.blank ? '\n' : '') + indented(depth) + row.text + (row.item && i < last ? separator : '') + row.tail + '\n').join('');
  }
  return { text: written(rows(0, false).list, 0, ''), removed: 0 };
}

// --- YAML ---

export async function countYAMLComments(text) {
  const { Lexer } = await import('yaml');
  let count = 0, previous;
  // \x1f comes in front of the text of a block value, which can hold lines that start with #.
  for (const token of new Lexer().lex(text)) { if (token[0] === '#' && previous !== '\x1f') count++; previous = token; }
  return count;
}
const MERGE_PROBLEM = /^Merge sources must be maps/;
// Returns the values and the formatted text of a YAML file. Several documents give a list and `several` is true.
export async function formatYAML(source, { indent = 2 } = {}) {
  const read = await parseYAMLDocuments(source), { documents } = read, several = documents.length > 1;
  // Only the values take over the names behind the key <<. Where these are no mapping, or one that contains
  // the key, it stays an ordinary key.
  const { data } = source.includes('<<') ? await parseYAMLDocuments(source, { merge: true }).catch(error => { if (MERGE_PROBLEM.test(error.message) || error.message === MERGE_LOOP) return read; throw error; }) : read;
  const texts = documents.map((document, i) => {
    if (i) document.directives.docStart = true;
    const text = document.toString({ indent, flowCollectionPadding: false });
    return data[i] === null ? text.replace(/^[ \t]+#/gm, '#').trimEnd() + '\n' : text;
  });
  const found = await countYAMLComments(source);
  // A file without any document can still hold comments.
  const text = documents.length ? texts.join('') : found ? source.trim().replace(/^[ \t]+/gm, '') + '\n' : 'null\n';
  return { data: several ? data : data[0] ?? null, several, count: documents.length, text, comments: found, lost: found - await countYAMLComments(text) };
}

// Text that writeYAML() writes as it stands, without quotes: a date, or a number that keeps its digits.
export class YAMLText { constructor(text) { this.text = text; } }
const textTag = {
  identify: value => value instanceof YAMLText, default: true, tag: 'tag:yaml.org,2002:timestamp',
  test: /^(?:\d{4}-\d\d-\d\d(T[\d:.]+(Z|[+-]\d\d:\d\d)?)?|-?\d+\.0(e[-+]\d+)?)$/, resolve: String, stringify: ({ value }) => value.text,
};
// A decimal with the point and the signed exponent that readers of YAML 1.1 need: 5 gives 5.0 and 5e22 gives 5.0e+22.
export const yamlDecimal = number => (Object.is(number, -0) ? '-0' : String(number)).replace(/^\+/, '').replace(/^(-?\d+)(?=[eE]|$)/, '$1.0').replace(/[eE](?=\d)/, 'e+');
// Text that readers of YAML 1.1 refuse or change unless it is in double quotes: the signs = and <<, a tab in text of
// one line, and control characters, line separators and byte order marks, which are also written as \u escapes.
const NOT_PRINTED = /[\x7F-\x9F\u2028\u2029\uFEFF\uFFFE\uFFFF]/g;
const needsQuotes = value => value === '=' || value === '<<' || value.search(NOT_PRINTED) >= 0 || value.includes('\t') && !value.includes('\n');
// Writes data as YAML that readers of YAML 1.1, such as Python's, and of YAML 1.2 read in the same way. Text such as
// yes, on or 07:32:00 is quoted, because only some of them would read it as text. BigInt and ExactNumber keep every
// digit, and bytes become !!binary.
export async function writeYAML(data, { indent = 2 } = {}) {
  const { Document, visit } = await import('yaml');
  const written = mapNumbers(data, value => value instanceof ExactNumber || typeof value === 'number' && /^[^.]*e/.test(value) ? new YAMLText(yamlDecimal(value)) : value);
  const document = new Document(written, { customTags: tags => [textTag, ...tags, 'binary'], compat: 'yaml-1.1' });
  // Lines of a text that is the whole document would stand without indentation, which some readers refuse.
  visit(document, { Scalar(key, node) { if (typeof node.value === 'string' && (needsQuotes(node.value) || key === null && /[\r\n]/.test(node.value))) node.type = 'QUOTE_DOUBLE'; } });
  return document.toString({ indent }).replace(NOT_PRINTED, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
}

// Keys become names, and the number 1 and the text "1" become the same one: one of the two values would be lost.
function checkNames(document, { isAlias, isCollection, visit }) {
  const check = (_, mapping) => {
    // A set keeps both.
    if (mapping.tag === 'tag:yaml.org,2002:set') return;
    const names = new Set();
    for (const { key } of mapping.items) {
      const node = isAlias(key) ? key.resolve(document) : key;
      // "<<" of YAML 1.1 takes the names of other mappings and is none itself.
      if (typeof node?.value === 'symbol') continue;
      const name = isCollection(node) ? stringifyJSON(node.toJS(document)) : String(node?.value ?? '');
      if (names.has(name)) throw new Error(`Two keys in the YAML become the same name, “${name}”, so one value would be lost. Rename one of them.`);
      names.add(name);
    }
  };
  visit(document, { Map: check, Seq: (key, node) => node.tag === 'tag:yaml.org,2002:omap' ? check(key, node) : undefined });
}
// The place of a node in a document, such as owner.zip or list[2]. `above` holds the nodes around it.
function nodePlace(node, above, start) {
  let path = start;
  above.slice(1).forEach((parent, i) => {
    const next = above[i + 2] ?? node;
    if (parent.key !== undefined) path = place(path, String(parent.key?.source ?? parent.key));
    else if (!above[i + 2]?.key && parent.items) path += `[${parent.items.indexOf(next)}]`;
  });
  return path;
}
// A long decimal and a long time both come as ExactNumber. This tells them apart.
export const isTime = value => /^\d{4}-|:/.test(value.text);
// Reads every document of a YAML file that holds something, with whole numbers as BigInt. A decimal or time with more
// digits than JavaScript holds is an ExactNumber with the typed text, and a day without a time stays one. Refuses keys
// that become the same name. `tags` names the tags that say nothing to the reader, such as !Ref: their values are kept
// as they stand. The key << takes over the names of other mappings, as in YAML 1.1. `padded` holds the places of numbers
// that start with zeros, such as 02134.
export async function readYAMLValues(input) {
  const [documents, yaml, { TomlDate }] = await Promise.all([readYAMLStream(input, { merge: true }), import('yaml'), import('smol-toml')]);
  const tags = new Set(), padded = [], own = tag => tag?.startsWith('tag:yaml.org,2002:') ? '!!' + tag.slice(18) : tag;
  for (const document of documents) if (document.errors.length) throw document.errors[0];
  const filled = documents.filter(document => document.contents && !(document.contents.value === null && document.contents.source === ''));
  const values = filled.map((document, at) => {
    const Scalar = (key, node, above) => {
      const { source = '', tag } = node, digits = source.replaceAll('_', '');
      const decimal = /^[+-]?(\.\d+|\d+(\.\d*)?)([eE][+-]?\d+)?$/.test(digits);
      let { value } = node;
      // The reader takes !!float 3 for text, because it has no point.
      if (decimal && tag === 'tag:yaml.org,2002:float' && typeof value === 'string') value = node.value = Number(digits);
      // Only as many places as a note names are worked out.
      if (/^[+-]?0\d/.test(digits) && (typeof value === 'number' || typeof value === 'bigint')) padded.push(padded.length < 8 ? nodePlace(node, above, filled.length > 1 ? `[${at}]` : '') || 'the value' : '');
      if (typeof value === 'number') {
        if (decimal && typeof exactNumber(digits) !== 'number') node.value = key === 'key' ? source : new ExactNumber(digits);
      } else if (value instanceof Date) {
        if (/^\d{4}-\d\d-\d\d/.test(source) && !dayExists(source)) throw new Error(`The day ${source.slice(0, 10)} does not exist. Correct it and convert again.`);
        // As a name, a date would be written out in words and in local time.
        if (key === 'key') node.value = source;
        else if (/:\d\d\.\d{3}\d*[1-9]/.test(source)) node.value = new ExactNumber(source);
        else if (/^\d{4}-\d\d-\d\d$/.test(source)) node.value = new TomlDate(source);
      } else if (typeof value === 'string' && tag && tag !== '!' && tag !== 'tag:yaml.org,2002:str') tags.add(own(tag));
    };
    const Collection = (_, node) => { if (node.tag && !node.tag.startsWith('tag:yaml.org,2002:')) tags.add(node.tag); };
    yaml.visit(document, { Scalar, Collection });
    checkNames(document, yaml);
    try { return document.toJS(); } catch (error) {
      throw MERGE_PROBLEM.test(error.message) ? new Error('The key << takes over the names of another mapping, but its value here is none. Put << in quotes if it is an ordinary key.') : error;
    }
  });
  return { values, tags: [...tags], padded };
}
export const leadingZeros = places => places.length ? `These numbers start with zeros, which a number does not keep: ${listNames(places)}. Put them in quotes in the YAML if they are codes, such as a postcode.` : '';
// Turns values from readYAMLValues() into values for JSON. Long numbers keep their digits. JSON has no infinity and
// "not a number", so they become text, listed in `texts`. Bytes become Base64 text, listed in `binary`. Sets and
// ordered maps become lists and objects.
export function dataToJSON(input) {
  const texts = [], binary = [], parents = new Set();
  const read = (value, path) => {
    if (typeof value === 'bigint') return shortInteger(value);
    if (typeof value === 'number' && !Number.isFinite(value)) { texts.push(path || 'the value'); return Number.isNaN(value) ? '.nan' : value > 0 ? '.inf' : '-.inf'; }
    if (value instanceof ExactNumber) return isTime(value) ? value.text : jsonNumber(value.text);
    if (value instanceof Uint8Array) { binary.push(path || 'the value'); return base64(value); }
    if (!isNested(value) || value instanceof Date) return value;
    if (parents.has(value)) throw new Error(`${path || 'The value'} refers to a value that contains it, and JSON cannot hold that.`);
    parents.add(value);
    let copy;
    if (Array.isArray(value) || value instanceof Set) copy = Array.from(value, (item, i) => read(item, `${path}[${i}]`));
    else {
      const entries = value instanceof Map ? [...value] : Object.entries(value);
      copy = objectFrom(entries.map(([key, item]) => [key, read(item, place(path, String(key)))]));
    }
    parents.delete(value);
    return copy;
  };
  return { data: read(input, ''), texts, binary };
}
const base64 = bytes => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
// JSON has no plus sign, no zeros in front, and digits on both sides of the point.
const jsonNumber = text => new ExactNumber(text.replace(/^\+/, '').replace(/^(-?)0*(?=\d)/, '$1').replace(/^(-?)(?=\.)/, '$10').replace(/\.(?!\d)/, ''));

// --- TOML ---

// Times with more digits than the milliseconds of a Date, and decimals with more digits than a Number holds, both in
// the place of a value and outside texts and comments.
const LONG_TIME = /("""(?:[^\\]|\\[^])*?"{3,5}|'''[^]*?'{3,5}|"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|#[^\n]*)|(?<![\w-])(\d{4}-\d\d-\d\d[Tt ])?(\d\d:\d\d:\d\d\.\d{4,})([Zz]|[+-]\d\d:\d\d)?/g;
const LONG_DECIMAL = /("""(?:[^\\]|\\[^])*?"{3,5}|'''[^]*?'{3,5}|"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|#[^\n]*)|(?=[+-]?\d)(?<=[=[,](?:\s|#[^\n]*\n)*)[+-]?\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?(?![\w.:+-])(?!\s*=)/g;
const NUMBER_KEY = /(?:^|[\s.[{,])["']?\d+["']?[ \t]*[.=\]]|\\(?:u|U0000)003\d/m;
const writtenDigits = key => key[0] === '"' ? key.replace(/\\(?:u|U0000)003(\d)/g, '$1') : key;
const missingDay = (day, line) => new Error(`The day ${day} on line ${line} does not exist.`);
// Reads TOML with whole numbers as BigInt, and keys in their order. Times and decimals that JavaScript would cut short are ExactNumber.
export async function readTOML(input) {
  const { parse: read } = await import('smol-toml'), options = { integersAsBigInt: true };
  const parse = (text, options) => {
    try { return read(text, options); } catch (error) {
      // Chrome takes 2003-02-30 as 2 March, and formatTOML() finds it. In Firefox and Safari it is no date, and the library ends here.
      const day = /^\d{4}-\d\d-\d\d/.exec(text.split('\n')[error.line - 1]?.slice(error.column - 1))?.[0];
      throw day && !dayExists(day) ? missingDay(day, error.line) : error;
    }
  };
  const parsed = parse(input, options);
  let mark;
  do mark = '#' + Math.random().toString(36).slice(2) + ':'; while (input.includes(mark));
  const kept = [], keep = text => `"${mark}${kept.push(new ExactNumber(text)) - 1}"`;
  // A key such as 200 gets a name that stays in its place.
  const named = NUMBER_KEY.test(input) ? formatTOML(input, { key: name => /^(["']?)\d+\1$/.test(writtenDigits(name)) ? `"${mark}${writtenDigits(name).replace(/\D/g, '')}"` : name }).text : input;
  const source = named
    .replace(LONG_TIME, (all, other, date = '', time, zone = '') => other ? all : keep((date && date.slice(0, 10) + 'T') + time + zone.toUpperCase()))
    .replace(LONG_DECIMAL, (all, other) => {
      const typed = all.replaceAll('_', '');
      return !other && /[.eE]/.test(typed) && exactNumber(typed) instanceof ExactNumber ? keep(typed) : all;
    });
  if (!kept.length && !source.includes(mark)) return parsed;
  const put = value => {
    if (typeof value === 'string') return value.startsWith(mark) ? kept[value.slice(mark.length)] : value;
    if (Array.isArray(value)) return value.map(put);
    if (!isNested(value) || value instanceof Date) return value;
    return objectFrom(Object.entries(value).map(([key, item]) => [key.startsWith(mark) ? key.slice(mark.length) : key, put(item)]));
  };
  return put(parse(source, options));
}
const TOML_VALUE = /"""(?:[^\\]|\\[^])*?"{3,5}|'''[^]*?'{3,5}|"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|\d{4}-\d\d-\d\d \d\d:[^\s,\]}#]*|[^\s,[\]{}#="']+/y;
const TOML_KEY = /"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|[^\s.=\]"'#,{}]+/y;
// Formats a TOML file that parses without errors: one space around =, two per level in lists, an empty line in front
// of each table. Order, comments and the way values are written stay. Returns the text and the number of comments.
// Refuses days that do not exist. `key` can change the names of keys.
export function formatTOML(source, { key: renamed = name => name } = {}) {
  source = source.replace(/^\ufeff/, '');
  let at = 0, count = 0;
  const skip = () => { while (/[ \t\r]/.test(source[at] ?? '')) at++; };
  const read = pattern => {
    pattern.lastIndex = at;
    const found = pattern.exec(source)?.[0];
    if (!found) throw new Error(`This TOML text could not be formatted near "${source.slice(at, at + 20)}".`);
    at += found.length;
    return found;
  };
  const comment = () => { count++; return read(/#[^\n]*/y).trimEnd(); };
  const key = () => {
    const parts = [];
    for (;;) {
      skip();
      parts.push(renamed(read(TOML_KEY)));
      skip();
      if (source[at] !== '.') return parts.join('.');
      at++;
    }
  };
  const pair = depth => { const name = key(); at++; return `${name} = ${value(depth)}`; };
  function value(depth) {
    skip();
    const open = source[at];
    if (open !== '[' && open !== '{') {
      const text = read(TOML_VALUE);
      // smol-toml reads 2003-02-30 as 2 March.
      if (/^\d{4}-\d\d-\d\d/.test(text) && !dayExists(text)) throw missingDay(text.slice(0, 10), source.slice(0, at).split('\n').length);
      return text;
    }
    const close = open === '[' ? ']' : '}', rows = [[]];
    at++;
    for (;;) {
      skip();
      const char = source[at], row = rows.at(-1);
      if (char === close) { at++; break; }
      if (char === undefined) throw new Error('This TOML text ends inside a list.');
      if (char === '\n') { at++; rows.push([]); }
      else if (char === '#') row.push(comment());
      else if (char === ',') { at++; row.push((row.pop() ?? '') + ','); }
      else row.push(open === '[' ? value(depth + 1) : pair(rows.length > 1 ? depth + 1 : depth));
    }
    if (rows.length === 1) return rows[0].length ? `${open} ${rows[0].join(' ')} ${close}` : open + close;
    const head = rows[0][0]?.startsWith('#') ? ' ' + rows.shift()[0] : '';
    const lines = rows.map(row => row.join(' ')).filter((line, i, all) => line || i && all[i - 1] && all.slice(i).some(Boolean));
    if (!lines.length && !head) return open + close;
    return `${open}${head}\n${lines.map(line => (line && indented(depth + 1)) + line + '\n').join('')}${indented(depth)}${close}`;
  }
  const lines = [];
  while (at < source.length) {
    skip();
    if (at >= source.length) break;
    if (source[at] === '\n') { at++; if (lines.length && lines.at(-1)) lines.push(''); continue; }
    if (source[at] === '#') { lines.push(comment()); }
    else {
      let line;
      if (source[at] === '[') {
        const [open, close] = source[at + 1] === '[' ? ['[[', ']]'] : ['[', ']'];
        at += open.length;
        line = open + key() + close;
        at += close.length;
        // The empty line goes in front of the comments that belong to the table.
        let place = lines.length;
        while (lines[place - 1]?.startsWith('#')) place--;
        if (place && lines[place - 1]) lines.splice(place, 0, '');
      } else line = pair(0);
      skip();
      if (source[at] === '#') line += ' ' + comment();
      lines.push(line);
    }
    if (source[at] === '\n') at++;
  }
  return { text: lines.join('\n').trimEnd() + '\n', comments: count };
}

const place = (path, key) => /^[\w-]+$/.test(key) ? (path ? path + '.' : '') + key : `${path}[${JSON.stringify(key)}]`;
// Turns values from readTOML() into values for JSON. 1.0 stays 1.0. JSON has no inf
// and nan, so they become text, and their places are added to `texts`.
export function tomlToData(value, texts = [], path = '') {
  if (typeof value === 'bigint') return shortInteger(value);
  if (value instanceof ExactNumber) return isTime(value) ? value.text : jsonNumber(value.text);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) { texts.push(path); return Number.isNaN(value) ? 'nan' : value > 0 ? 'inf' : '-inf'; }
    return Number.isInteger(value) && Math.abs(value) < 1e21 ? new ExactNumber((Object.is(value, -0) ? '-0' : String(value)) + '.0') : value;
  }
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item, i) => tomlToData(item, texts, `${path}[${i}]`));
  if (!isNested(value)) return value;
  return objectFrom(Object.entries(value).map(([key, item]) => [key, tomlToData(item, texts, place(path, key))]));
}
// Turns data into what smol-toml's stringify with { numbersAsFloat: true } needs: a BigInt is a whole number, a Number
// is a decimal. TOML has no null, so such keys are left out and listed in `missing`. Whole numbers of more than 64 bits
// become text, listed in `texts`, and so does an ExactNumber, listed in `inexact`. Bytes become Base64 text, listed in
// `binary`. Sets and ordered maps become lists and tables. smol-toml writes -0.0 as 0.0, so it is a marked text in the
// data. Pass the TOML text through finish() to get -0.0.
export function dataToTOML(input, { mark = '#' + Math.random().toString(36).slice(2) + ':', asNumber = value => value } = {}) {
  const missing = [], texts = [], inexact = [], binary = [], parents = new Set();
  const read = (value, path) => {
    value = asNumber(value);
    if (typeof value === 'number') return Object.is(value, -0) ? mark + '-0.0' : value;
    if (typeof value === 'bigint') {
      if (BigInt.asIntN(64, value) === value) return value;
      texts.push(path);
      return String(value);
    }
    if (value instanceof ExactNumber) { inexact.push(path); return value.text; }
    if (value instanceof Uint8Array) { binary.push(path); return base64(value); }
    if (value === null || value === undefined) throw new Error(`TOML has no null, and leaving it out of the list ${path.replace(/\[\d+\]$/, '')} would move the other values. Remove it or give it a value.`);
    if (!isNested(value) || value instanceof Date) return value;
    if (parents.has(value)) throw new Error(`${path} refers to a value that contains it, and TOML cannot hold that.`);
    parents.add(value);
    let copy;
    if (Array.isArray(value) || value instanceof Set) copy = [...value].map((item, i) => read(item, `${path}[${i}]`));
    else {
      const entries = value instanceof Map ? [...value] : Object.entries(value);
      copy = objectFrom(entries.flatMap(([key, item]) => {
        if (item !== null) return [[key, read(item, place(path, key))]];
        missing.push(place(path, key));
        return [];
      }));
    }
    parents.delete(value);
    return copy;
  };
  return { data: read(input, ''), missing, texts, inexact, binary, finish: toml => toml.replaceAll(`"${mark}-0.0"`, '-0.0') };
}
// Reads JSON for dataToTOML, so that 1 stays a whole number and 1.0 a decimal. A decimal with too many digits is an
// ExactNumber.
export function jsonToTOMLData(source) {
  let mark;
  do mark = '#' + Math.random().toString(36).slice(2) + ':'; while (source.includes(mark));
  // The first reading reports faults in the JSON at their right places.
  parseJSON(source);
  const input = parseJSON(source.replace(/"[^"\\]*(?:\\[^][^"\\]*)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, token => token[0] === '"' || /^-?\d+$/.test(token) ? token : `"${mark}${token}"`));
  if (!isNested(input) || Array.isArray(input)) throw new Error('Enter a JSON object. TOML files hold names with values.');
  const asNumber = value => typeof value === 'number' ? BigInt(value) : typeof value === 'string' && value.startsWith(mark) ? exactNumber(value.slice(mark.length)) : value;
  return dataToTOML(input, { mark, asNumber });
}

// --- INI ---

// Sections that appear twice are joined. Whole numbers and true or false get their type, unless they are quoted or
// would look different as a number, such as 007. Returns the data and what was lost or replaced.
export function readINI(source) {
  const root = emptyObject(), sections = new Map(), repeated = new Set();
  let current = root, name = '', count = 0;
  for (const raw of source.split(/\r\n?|\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^[;#]/.test(line)) { count++; continue; }
    const section = line.match(/^\[([^\]]+)\]\s*([;#].*)?$/) || line.match(/^\[(.+)\]$/);
    if (section) {
      name = section[1].trim();
      if (section[2]) count++;
      if (!sections.has(name)) {
        if (name in root) throw new Error(`"${name}" is both a key and a section, and JSON can hold only one of them. Rename one.`);
        sections.set(name, root[name] = emptyObject());
      }
      current = sections.get(name);
      continue;
    }
    const pair = line.match(/^([^=]*[^\s=])\s*=\s*(.*)$/);
    if (!pair) throw new Error(`INI line is not KEY=value: "${line}"`);
    const [, key, value] = pair;
    if (key in current) repeated.add(name ? `${name}.${key}` : key);
    current[key] = readINIValue(value);
  }
  return { data: root, comments: count, repeated: [...repeated] };
}
function readINIValue(value) {
  const quote = value[0];
  if (value.length > 1 && (quote === '"' || quote === "'") && value.endsWith(quote)) {
    const inner = value.slice(1, -1);
    // 'a' and 'b' is not one quoted text.
    if (!inner.replace(/\\[^]/g, '').includes(quote)) return inner;
  }
  if (value === 'true' || value === 'false') return value === 'true';
  return /^-?\d+$/.test(value) && value !== '-0' && String(exactNumber(value)) === value ? exactNumber(value) : value;
}
// Lists and nested objects become JSON text. So does text that INI cannot hold on one line, listed in `quoted`.
export function writeINI(data) {
  if (!isNested(data) || Array.isArray(data)) throw new Error('Enter a JSON object.');
  const lines = [], quoted = [], nulls = [];
  const write = (key, value, path) => {
    if (key !== key.trim() || !key || /[=\r\n]|^[;#[]/.test(key)) throw new Error(`INI cannot hold the key ${JSON.stringify(path)}. Rename it.`);
    if (value === null) nulls.push(path);
    let shown = isNested(value) ? stringifyJSON(value) : String(value);
    if (typeof value === 'string' && shown && readINIValue(shown.trim()) !== shown && String(readINIValue(shown.trim())) !== shown || /[\r\n]/.test(shown)) {
      const quote = ['"', "'"].find(quote => !shown.includes(quote));
      if (quote && !/[\r\n]/.test(shown)) shown = quote + shown + quote;
      else { quoted.push(path); shown = JSON.stringify(shown); }
    }
    lines.push(`${key} = ${shown}`);
  };
  const isSection = value => isNested(value) && !Array.isArray(value);
  for (const [key, value] of Object.entries(data)) if (!isSection(value)) write(key, value, key);
  for (const [section, values] of Object.entries(data)) {
    if (!isSection(values)) continue;
    if (section !== section.trim() || !section || /[\r\n]/.test(section)) throw new Error(`INI cannot hold the section ${JSON.stringify(section)}. Rename it.`);
    if (lines.length) lines.push('');
    lines.push('[' + section + ']');
    for (const [key, value] of Object.entries(values)) write(key, value, `${section}.${key}`);
  }
  return { text: lines.join('\n') + '\n', quoted, nulls };
}
