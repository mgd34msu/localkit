// The patterns of the Markdown and YAML readers keep a note for every character of a long line, and the browser runs out
// of room for them: at a picture that is written into the text as a data: address, a few million characters are enough.
// So the long parts that no reader looks into are taken out before it reads, and put back into what it has read.
// No page access.
//
//   const short = shortenLong(text);
//   short.restore(read(short.text))     strings, arrays, plain objects and Maps, which are changed in place
//   shortenLong(text, longWords)        for YAML: only words of letters, digits, / + and %, which mean the same in quotes
//   lexMarkdown(Lexer, text, links)     the same for the lexer of marked, which also gets long paragraphs read
//
// No pattern here repeats over the long text, because that is what runs out of room.

const LONG = 1000, EDGE = 40; // characters
// A base64 or percent-coded word. Nothing in it means anything to Markdown or YAML.
const inWord = code => code >= 97 && code <= 122 || code >= 65 && code <= 90 || code >= 47 && code <= 57 || code === 43 || code === 37;
// What a taken out part must not hold, because it could change what surrounds it: a code span or the bar of a table.
const BREAKS = /[`|]/;

// The quoted values of attributes in HTML, such as the address of a picture or the path of a drawing. Returns [from, to] of
// each long line in them. The line breaks stay, and so do both ends of a line, because they decide where a paragraph ends.
function longValues(text) {
  const found = [], quoted = /=[ \t\r\n]{0,100}["']/g;
  let last = 0; // behind the value found before, which is in a tag
  for (let match; (match = quoted.exec(text));) {
    const from = quoted.lastIndex, to = text.indexOf(text[from - 1], from);
    if (to - from <= LONG) continue;
    const since = Math.max(last, match.index - LONG), before = text.slice(since, match.index).replace(/"[^"<]*"|'[^'<]*'/g, '""'), open = before.lastIndexOf('<');
    // Behind a long value of the same tag, the "<" of the tag is further back.
    const inTag = open >= 0 ? before[open - 1] !== '\\' && /^<[a-z][^>]*\s[^\s"'<>/=]+\s*$/i.test(before.slice(open)) : last > 0 && since === last && /^[^>]*\s[^\s"'<>/=]+\s*$/.test(before);
    if (!inTag || BREAKS.test(text.slice(from, to))) continue;
    for (let at = from; at < to;) {
      const next = text.indexOf('\n', at), end = next < 0 || next > to ? to : next, start = at === from ? at : at + EDGE, stop = end === to ? to : end - EDGE;
      if (stop - start > LONG) found.push([start, stop]);
      at = end + 1;
    }
    quoted.lastIndex = last = to + 1;
  }
  return found;
}
// data: addresses where Markdown, HTML or CSS have an address: ](…), ]: …, <…>, =… and url(…). Returns [from, to] of
// what follows the comma.
function longAddresses(text) {
  const found = [], start = /data:/gi, head = /data:[^,\s"'<>()`|\\]{0,200},/iy, angleEnd = /[>\n<`|\\]/g, end = /[\s<>"`|\\()]/g, unquotedEnd = /[\s<>"`|\\()='\]]/g;
  for (let match; (match = start.exec(text));) {
    head.lastIndex = match.index;
    if (!head.test(text)) continue;
    const from = head.lastIndex, before = text.slice(Math.max(0, match.index - 200), match.index);
    let to;
    if (before.endsWith('<')) {
      angleEnd.lastIndex = from;
      const last = angleEnd.exec(text);
      if (last?.[0] !== '>') continue;
      to = last.index;
    } else if (/(?:\]\(|\]:)\s*$|[=(]["']?$/.test(before)) {
      // As in Markdown, brackets that are opened in an address belong to it. A value of HTML without quotation marks
      // cannot hold "=" or "'", so what holds one stays, and is read as before. A value in "'" ends at the next one.
      const ends = /[='][ \t]*$/.test(before) ? unquotedEnd : end;
      let open = 0;
      ends.lastIndex = from;
      for (;;) {
        const last = ends.exec(text);
        to = last?.index ?? text.length;
        if (last?.[0] === '(') open++;
        else if (last?.[0] === ')' && open) open--;
        else break;
      }
    } else continue;
    if (to - from <= LONG) continue;
    found.push([from, to]);
    start.lastIndex = to;
  }
  return found;
}
// Long words, wherever they stand. Their first and last characters stay, which is what the readers look at.
export function longWords(text) {
  const found = [];
  // Every word longer than LONG has a character at one of these places.
  for (let at = LONG; at < text.length; at += LONG) {
    if (!inWord(text.charCodeAt(at))) continue;
    let from = at, to = at + 1;
    while (from > 0 && inWord(text.charCodeAt(from - 1))) from--;
    while (to < text.length && inWord(text.charCodeAt(to))) to++;
    if (to - from > LONG) found.push([from + EDGE, to - EDGE]);
    at = Math.floor(to / LONG) * LONG;
  }
  return found;
}

export function shortenLong(source, ...finders) {
  let text = String(source), mark = 'lklong';
  if (text.length <= LONG) return { text, restore: value => value };
  while (text.toLowerCase().includes(mark)) mark += 'q';
  const parts = [];
  for (const find of finders.length ? finders : [longValues, longAddresses, longWords]) {
    let short = '', done = 0;
    for (const [from, to] of find(text)) {
      const part = text.slice(from, to);
      // A space in an address makes a difference to the readers, so it stays one.
      short += text.slice(done, from) + mark + parts.push(part) + (/\s/.test(part) ? ' z' : 'z');
      done = to;
    }
    if (done) text = short + text.slice(done);
  }
  if (!parts.length) return { text, restore: value => value };
  const marks = new RegExp(`${mark}(\\d+) ?z`, 'g');
  // A part can hold the mark of a part that was taken out earlier.
  const whole = string => string.includes(mark) ? string.replace(marks, (_, number) => whole(parts[number - 1])) : string;
  const restore = value => {
    if (typeof value === 'string') return whole(value);
    if (value instanceof Map) {
      const entries = [...value];
      value.clear();
      for (const [key, entry] of entries) value.set(restore(key), restore(entry));
    } else if (Array.isArray(value) || value && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
      // The lexer of marked keeps the addresses of "[name]: address" lines as a property of its list.
      for (const key of Object.keys(value)) value[key] = restore(value[key]);
    }
    return value;
  };
  return { text, restore };
}

// marked looks at the start of every paragraph for a heading underlined with === or ---, with a pattern that keeps a note
// for every character of it: a paragraph of some million characters, such as a long log without empty lines, was too much.
// This pattern finds the same headings and keeps a note for every line only.
const line = '[^\\n\\r\\u2028\\u2029]*';
function readLongParagraphs(rules) {
  const { source, flags } = rules.lheading;
  rules.lheading = new RegExp(source.replace('((?:.|\\n(?!', `((?=[^\\n])${line}(?:\\n(?!`).replace('))+?)\\n', `)${line})*?)\\n`), flags);
}

// The tokens of a Markdown text, with the addresses of the "[name]: address" lines, to which `links` can add more.
export function lexMarkdown(Lexer, source, links) {
  const short = shortenLong(source), lexer = new Lexer();
  // The patterns are the same object for every lexer, and a second change finds nothing to replace.
  readLongParagraphs(lexer.tokenizer.rules.block);
  Object.assign(lexer.tokens.links, links);
  return short.restore(lexer.lex(short.text));
}
