// Minifiers for SQL, CSS and HTML and a formatter for XML that change only layout: text in quotes, comments that
// matter and preserved blocks come out as they were typed. No page access.

// ---- SQL ----

// Written as runs of ordinary characters between the special ones, so that a text of any length can be matched.
const quoted = (mark, inner) => `${mark}[^${inner}]*(?:(?:${mark}${mark}${inner.length > 1 ? '|\\\\[^]' : ''})[^${inner}]*)*${mark}`;
const sqlPieces = {
  dash: '--[^\\r\\n]*', hash: '#[^\\r\\n]*', block: '\\/\\*[^*]*\\*+(?:[^/*][^*]*\\*+)*\\/', nested: '\\/\\*', bracket: '\\[[^\\]]*(?:\\]\\][^\\]]*)*\\]',
  plain: quoted("'", "'"), name: quoted('"', '"'), tick: quoted('`', '`'),
  escaped: quoted("'", "'\\\\"), escapedName: quoted('"', '"\\\\'), escapedTick: quoted('`', '`\\\\'),
  eString: "(?<![\\w$])[eE]" + quoted("'", "'\\\\"), dollar: '(?<![\\w$])\\$(?:[A-Za-z_\\u0080-\\uffff][\\w\\u0080-\\uffff]*)?\\$',
  triple: "'''|\"\"\"", xString: "(?<![\\w$])[xX]'[^']*'",
};
const sqlDialects = {
  // Read as the package sql-formatter does without a chosen database. The minifier compares several readings instead.
  sql: 'dash block xString escaped name tick',
  standard: 'dash block plain name tick',
  postgresql: 'dash nested eString plain name dollar',
  mysql: 'hash dash block escaped escapedName tick',
  sqlite: 'dash block plain name tick bracket',
  bigquery: 'hash dash block triple escaped escapedName escapedTick',
  tsql: 'dash nested plain name bracket',
};
// Without a chosen dialect, a character keeps its place when any of these readings has it in quotes or in a comment.
const anyDialect = ['standard', 'postgresql', 'mysql', 'sqlite', 'bigquery', 'tsql'];

// The quoted texts and comments of one dialect. `open` marks a quote or comment without an end.
function readSQL(sql, dialect) {
  const kinds = sqlDialects[dialect].split(' ');
  // What is left of a quote or comment that did not match as a whole.
  const rest = `\\/\\*|['"${kinds.some(kind => /tick/i.test(kind)) ? '`' : ''}${kinds.includes('bracket') ? '\\[' : ''}]`;
  const pattern = new RegExp([...kinds.map(kind => `(${sqlPieces[kind]})`), `(${rest})`].join('|'), 'g');
  const pieces = [], names = [...kinds, 'unfinished'];
  for (let match; (match = pattern.exec(sql));) {
    let index = 1;
    while (match[index] === undefined) index++;
    const kind = names[index - 1];
    let end = pattern.lastIndex;
    if (kind === 'nested') {
      const marks = /\/\*|\*\//g;
      marks.lastIndex = end;
      let depth = 1;
      for (let mark; depth && (mark = marks.exec(sql)); end = marks.lastIndex) depth += mark[0] === '/*' ? 1 : -1;
      if (depth) return { pieces: [...pieces, { kind, start: match.index, end: sql.length }], open: true };
    } else if (kind === 'triple') {
      // ''' or three double quotes, up to the next three of the same. A backslash takes the next character along.
      const marks = new RegExp(`\\\\[^]|${match[0]}`, 'g');
      marks.lastIndex = end;
      let found;
      do found = marks.exec(sql); while (found && found[0] !== match[0]);
      if (!found) return { pieces: [...pieces, { kind, start: match.index, end: sql.length }], open: true };
      end = marks.lastIndex;
    } else if (kind === 'dollar') {
      const close = sql.indexOf(match[0], end);
      if (close < 0) return { pieces: [...pieces, { kind, start: match.index, end: sql.length }], open: true };
      end = close + match[0].length;
    } else if (kind === 'unfinished') return { pieces: [...pieces, { kind, start: match.index, end: sql.length }], open: true };
    pieces.push({ kind, start: match.index, end });
    pattern.lastIndex = end;
  }
  return { pieces, open: false };
}
const closers = { ')': '(', ']': '[', '}': '{' };
// The brackets that are open in front of `end`, outside of quotes and comments, as [bracket, position].
function openAt(sql, end, pieces) {
  const open = [];
  for (let i = 0, piece = 0; i < end; i++) {
    if (pieces[piece]?.start === i) i = pieces[piece++].end - 1;
    else if ('([{'.includes(sql[i])) open.push([sql[i], i]);
    else if (closers[sql[i]] && open.at(-1)?.[0] === closers[sql[i]]) open.pop();
  }
  return open;
}
const placeIn = (sql, at) => { const before = sql.slice(0, at).split('\n'); return `line ${before.length}, column ${before.at(-1).length + 1}`; };
// The package sql-formatter reads a text with 400 open brackets in a moment, and then writes for 10 seconds at its message about them, four times
// as long for twice as many. This finds such a text before, and gives the message, or ''. Without a dialect all readings have to agree.
export function openBrackets(sql, dialect) {
  let open = [];
  for (const name of dialect === 'sql' ? anyDialect : [sqlDialects[dialect] ? dialect : 'standard']) {
    const { pieces, open: unfinished } = readSQL(sql, name);
    if (unfinished) return '';
    open = openAt(sql, sql.length, pieces);
    if (open.length < 50) return '';
  }
  return `${open.length.toLocaleString('en-US')} brackets are not closed at the end of this SQL. The first is ${open[0][0]} at ${placeIn(sql, open[0][1])}, the last ${open.at(-1)[0]} at ${placeIn(sql, open.at(-1)[1])}.`;
}
// The package sql-formatter puts its whole grammar into a message, often more than 70,000 characters. This says in
// one or two sentences what stands where, and names a bracket that is not closed.
export function sqlMistake(message, sql, dialect) {
  const head = message.split('\nUnexpected ')[0], place = / at line (\d+) column (\d+)\.?(?:\n|$)/.exec(head);
  if (!place) return 'This SQL could not be read. Check it for a missing bracket, quote or word.';
  const at = ([line, column]) => `line ${line}, column ${column}`, short = text => text.length > 40 ? text.slice(0, 39) + '…' : text;
  const change = dialect === 'sql' ? ' If your database accepts this, choose its SQL dialect.' : '';
  const token = /^Unexpected \w+ token: \{"type":"(\w+)","raw":("(?:[^"\\]|\\.)*")/m.exec(message.slice(head.length + 1));
  // Without a token the reader could not even tell where the next word ends.
  if (!token) {
    const found = /Unexpected "(?<!Unexpected "[^]*?Unexpected ")([^]*)" at line /.exec(head)?.[1] ?? '';
    return `Unexpected “${short(found)}” at ${at(place.slice(1))}.${/^['"`]/.test(found) ? ' Is a quote not closed?' : ''}${change}`;
  }
  const { pieces } = readSQL(sql, sqlDialects[dialect] ? dialect : 'standard');
  const end = token[1] === 'EOF' ? sql.length : sql.split('\n').slice(0, place[1] - 1).join('\n').length + (place[1] > 1 ? 1 : 0) + Number(place[2]) - 1;
  const [bracket, from] = openAt(sql, end, pieces).at(-1) ?? [], opened = bracket && placeIn(sql, from);
  if (token[1] === 'EOF') return `Unexpected end at ${at(place.slice(1))}. ${bracket ? `The bracket ${bracket} at ${opened} is not closed.` : 'Something is missing there.'}${change}`;
  const raw = JSON.parse(token[2]);
  return `Unexpected “${short(raw)}” at ${at(place.slice(1))}. ${closers[raw] && !bracket ? 'No bracket is open there.' : `Something before it is missing or not finished${bracket ? `, inside of the bracket ${bracket} at ${opened}` : ''}.`}${change}`;
}
// Lines that a database client reads on their own: GO, DELIMITER, .mode and \d.
const clientLine = /^[ \t]*(?:GO(?:[ \t]+\d+)?[ \t]*(?:--.*)?$|DELIMITER\b|[.\\][A-Za-z!?])/i;
// The rows that follow COPY ... FROM stdin, up to the line "\.", are data: tabs and every space count there.
// psql's \copy is one line and needs no semicolon. With pstdin its rows do not come from the script.
const copyInput = /(^[ \t]*\\copy\b[^\r\n]*?)\bFROM[ \t]+STDIN\b[^\r\n]*|\bFROM[ \t\r\n]+STDIN\b/gim;
// The rest of such a statement with its semicolon, which has to be the last sign of its line
const copyRest = /[^;']*(?:'[^']*'[^;']*)*(;(?=[ \t]*(?:--[^\n]*)?\r?$))?/my;
export function minifySQL(sql, dialect = 'sql') {
  if (dialect !== 'sql' && dialect !== 'postgresql') return compactSQL(sql, dialect);
  let out = '', from = 0;
  copyInput.lastIndex = 0;
  // Where one statement does not end, neither does one that begins in it, unless only one of the two begins in a quoted text.
  const missed = [];
  for (let match; (match = copyInput.exec(sql));) {
    if (match[1] === undefined) {
      const at = copyInput.lastIndex;
      if (missed.some(one => { for (; one.at < at; one.at++) if (sql[one.at] === "'") one.quoted = !one.quoted; return at < one.end && !one.quoted; })) continue;
      copyRest.lastIndex = at;
      if (!copyRest.exec(sql)[1]) { missed.push({ at, quoted: false, end: copyRest.lastIndex }); if (missed.length > 2) missed.shift(); copyInput.lastIndex = at; continue; }
      copyInput.lastIndex = copyRest.lastIndex;
    }
    const after = copyInput.lastIndex;
    if (!match[1] && !/\bCOPY\b/i.test(sql.slice(Math.max(from, sql.lastIndexOf(';', match.index) + 1), match.index))) continue;
    // The words may stand in a quoted text or in a comment, where they start nothing. In a \copy line only the place
    // of the words counts: the rest of the line may end in a quoted delimiter or in a comment.
    const marks = match[1] ? [match.index, match.index + match[1].length] : [match.index, after - 1];
    const before = readSQL(sql.slice(from, marks[1] + 1), 'postgresql');
    if (before.open || before.pieces.some(({ start, end }) => marks.some(at => from + start <= at && at < from + end))) continue;
    const newline = sql.indexOf('\n', after);
    if (newline < 0) break;
    const last = /^\\\.[ \t]*\r?(?:\n|$)/gm;
    last.lastIndex = newline + 1;
    // Without the closing line everything that follows is read as rows.
    const end = last.exec(sql) ? last.lastIndex : sql.length;
    out += compactSQL(sql.slice(from, newline), dialect) + '\n' + sql.slice(newline + 1, end);
    from = copyInput.lastIndex = end;
  }
  return out + compactSQL(sql.slice(from), dialect);
}
function compactSQL(sql, dialect) {
  const all = (dialect === 'sql' ? anyDialect : [sqlDialects[dialect] ? dialect : 'standard']).map(name => readSQL(sql, name));
  // A reading that ends inside a quote is not how this statement is meant, unless none of them gets through.
  const readings = all.some(reading => !reading.open) ? all.filter(reading => !reading.open) : all;
  const kept = new Uint8Array(sql.length), commentEnds = new Set(), textStarts = new Set(), textEnds = new Set();
  for (const { pieces } of readings) for (const { kind, start, end } of pieces) {
    kept.fill(1, start, end);
    if (kind === 'dash' || kind === 'hash') commentEnds.add(end);
    else if (!['block', 'nested'].includes(kind)) { textStarts.add(start); textEnds.add(end); }
  }
  const lineAt = index => {
    const from = sql.lastIndexOf('\n', index - 1) + 1, to = sql.indexOf('\n', index);
    return sql.slice(from, to < 0 ? sql.length : to).replace(/\r$/, '');
  };
  // Only these characters are space for every database. A no-break space, for one, is part of a name in SQLite.
  const space = index => !kept[index] && ' \t\n\r\f\v'.includes(sql[index]);
  let out = '', from = 0;
  for (let i = 0; i < sql.length; i++) {
    if (!space(i)) continue;
    let end = i + 1;
    while (end < sql.length && space(end)) end++;
    // A line break stays where it ends a comment, joins two quoted texts or separates a client's command.
    const breaks = /[\r\n]/.test(sql.slice(i, end)) && (commentEnds.has(i) || textEnds.has(i) && textStarts.has(end) || clientLine.test(lineAt(i)) || clientLine.test(lineAt(end)));
    out += sql.slice(from, i) + (i === 0 || end === sql.length ? '' : breaks ? '\n' : ' ');
    from = end;
    i = end - 1;
  }
  return out + sql.slice(from);
}

// ---- CSS ----

// Comments, strings, escapes and addresses without quotes are read as one piece each. The rest is layout.
// A line break ends a string whose closing quote is missing, so it belongs to that piece and stays.
const cssString = mark => `${mark}[^${mark}\\\\\\n\\r\\f]*(?:\\\\(?:\\r\\n|[^])[^${mark}\\\\\\n\\r\\f]*)*(?:${mark}|\\r\\n|[\\n\\r\\f])?`;
const cssPieces = new RegExp([
  '\\/\\*[^]*?(?:\\*\\/|$)', cssString('"'), cssString("'"), '\\\\(?:[\\da-f]{1,6}(?:\\r\\n|[ \\t\\n\\r\\f])?|[^]|$)',
  'url\\((?![ \\t\\n\\r\\f]*["\'])[^\\\\)]*(?:\\\\[^]?[^\\\\)]*)*\\)?', '[^"\'\\\\/u]+', '[^]',
].join('|'), 'gi');
// Next to one of these a comment can go without a trace. Elsewhere it separates two words, as in .a/**/.b.
const besideComment = /[ \t\n\r\f{};,]/;
const compactCSS = code => code.replace(/[ \t\n\r\f]+/g, ' ').replace(/ ?([{};,]) ?/g, '$1')
  // The space before a colon stays: ".a :hover" is not ".a:hover". It goes only between a property and its value.
  .replace(/: /g, ':').replace(/([{;][\w-]+) :(?=[^{};]*[;}])/g, '$1:');
export function minifyCSS(css) {
  // Up to `needed`, the output ends a string with a line break, which must not be trimmed away.
  let out = '', code = '', needed = 0;
  const flush = () => { out += compactCSS(code); code = ''; };
  for (const match of css.matchAll(cssPieces)) {
    const piece = match[0];
    if (piece.startsWith('/*')) {
      const before = css[match.index - 1], after = css[match.index + piece.length];
      if (before && after && !besideComment.test(before) && !besideComment.test(after)) code += '/**/';
    } else if (/^(?:["'\\]|url\()/i.test(piece)) {
      flush();
      out += piece;
      if (/^["']/.test(piece) && /[\n\r\f]$/.test(piece)) needed = out.length;
    } else code += piece;
  }
  flush();
  // A loop, because a pattern for space at the end is slow on long runs of space inside the text.
  let end = out.length;
  while (end > needed && ' \t\n\r\f'.includes(out[end - 1]) && out[end - 2] !== '\\') end--;
  return out.slice(0, end).replace(/^[ \t\n\r\f]+/, '');
}

// ---- HTML ----

// The position behind the ">" of a tag whose name ends at `from`. A quote counts only where a value begins.
function tagEnd(html, from) {
  for (let i = from; i < html.length; i++) {
    if (html[i] === '>') return i + 1;
    if (html[i] !== '=') continue;
    let at = i + 1;
    while (' \t\n\f\r'.includes(html[at] || '-')) at++;
    if (html[at] === '"' || html[at] === "'") {
      const close = html.indexOf(html[at], at + 1);
      if (close < 0) break;
      i = close;
    } else {
      while (at < html.length && !' \t\n\f\r>'.includes(html[at])) at++;
      i = at - 1;
    }
  }
  return html.length;
}
// Where the end tag of a script, style or similar element starts. Their content is not read as HTML.
function rawEnd(html, name, from) {
  const marks = new RegExp(name === 'script' ? '<!--|-->|<\\/?script(?=[\\t\\n\\f\\r />])' : `<\\/${name}(?=[\\t\\n\\f\\r />])`, 'gi');
  marks.lastIndex = from;
  // Inside <!-- in a script, a nested <script> takes the next </script> with it.
  let comment = false, nested = false;
  for (let match; (match = marks.exec(html));) {
    const mark = match[0].toLowerCase();
    if (mark === '<!--') { comment = true; marks.lastIndex = match.index + 2; }
    else if (mark === '-->') comment = nested = false;
    else if (mark === '<script') nested ||= comment;
    else if (nested) nested = false;
    else return match.index;
  }
  return html.length;
}
const rawElements = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes']);
const blockEnd = /^<\/(?:div|section|article|header|footer|main|ul|ol|li|p|h[1-6])>$/i;
// Removes comments, and the space between the end of a block element and the next tag. Everything inside pre,
// script, style and textarea, and every attribute, stays as it is.
export function minifyHTML(html) {
  const parts = [];
  let preDepth = 0;
  const add = (kind, value) => {
    if (preDepth) kind = 'kept';
    if (kind === 'text' && parts.at(-1)?.kind === 'text') parts.at(-1).value += value;
    else parts.push({ kind, value });
  };
  const comment = /<!--(?:>|->|[^]*?--!?>)/y, tag = /<(\/?)([A-Za-z][^\t\n\f\r />]*)/y;
  for (let i = 0; i < html.length;) {
    if (html.startsWith('<!--', i)) {
      comment.lastIndex = i;
      const found = comment.exec(html)?.[0];
      // A comment without an end stays, so that nothing is lost without being seen.
      if (!found) { add('kept', html.slice(i)); break; }
      if (preDepth) add('kept', found);
      i += found.length;
      continue;
    }
    tag.lastIndex = i;
    const found = tag.exec(html);
    let end;
    if (found) {
      const [, closing, written] = found, name = written.toLowerCase();
      end = tagEnd(html, tag.lastIndex);
      if (!closing && rawElements.has(name)) {
        const close = rawEnd(html, name, end);
        end = close < html.length ? tagEnd(html, close + name.length + 2) : close;
        add('kept', html.slice(i, end));
      } else {
        if (name === 'pre' && closing) preDepth = Math.max(0, preDepth - 1);
        add('tag', html.slice(i, end));
        if (name === 'pre' && !closing) preDepth++;
      }
    } else if (html.startsWith('<![CDATA[', i)) {
      const close = html.indexOf(']]>', i);
      end = close < 0 ? html.length : close + 3;
      add('kept', html.slice(i, end));
    } else if (/^<[!?/]/.test(html.slice(i, i + 2))) {
      const close = html.indexOf('>', i);
      end = close < 0 ? html.length : close + 1;
      add('tag', html.slice(i, end));
    } else {
      const next = html.indexOf('<', i + 1);
      end = next < 0 ? html.length : next;
      add('text', html.slice(i, end));
    }
    i = end;
  }
  const layout = /^[\t\n\f\r ]+$/;
  return parts.map(({ kind, value }, i) => {
    if (kind !== 'text') return value;
    if (layout.test(value) && parts[i - 1]?.kind === 'tag' && blockEnd.test(parts[i - 1].value) && parts[i + 1]?.value.startsWith('<')) return '';
    if (!i) value = value.replace(/^[\t\n\f\r ]+/, '');
    if (i < parts.length - 1) return value;
    // A loop, because a pattern for space at the end is slow on long runs of space inside the text.
    let end = value.length;
    while (end && '\t\n\f\r '.includes(value[end - 1])) end--;
    return value.slice(0, end);
  }).join('');
}

// ---- XML ----

// Runs of ordinary characters between the special ones here too, so that a tag or DOCTYPE of any length is matched.
const xmlPieces = /<!--[^]*?-->|<!\[CDATA\[[^]*?\]\]>|<\?[^]*?\?>|<!DOCTYPE[^[\]>"']*(?:(?:"[^"]*"|'[^']*'|\[[^\]"'<]*(?:(?:<!--[^-]*(?:-(?!->)[^-]*)*-->|<\?[^?]*(?:\?(?!>)[^?]*)*\?>|"[^"]*"|'[^']*'|<(?!!--|\?))[^\]"'<]*)*\])[^[\]>"']*)*>|<[^<>"']*(?:(?:"[^"]*"|'[^']*')[^<>"']*)*>|[^<]+/g;
// One space between attributes and none around "=". Quoted values are not touched.
const tidyTag = tag => tag.replace(/("[^"]*"|'[^']*')|[ \t\n]+(?:=[ \t\n]*)?|=[ \t\n]*/g, (found, quoted, at, all) => quoted ?? (found.includes('=') ? '=' : /^\/?>$/.test(all.slice(at + found.length)) ? '' : ' '));
const preserves = tag => [...tag.matchAll(/[ \t\n]([^ \t\n=/>]+)[ \t\n]*=[ \t\n]*("[^"]*"|'[^']*')/g)].some(([, name, value]) => name === 'xml:space' && value.slice(1, -1) === 'preserve');
// Indents a well-formed document. Only the space between elements changes: an element with text of its own, or
// with xml:space="preserve", is copied as written, and so are the declaration, the DOCTYPE and entities.
export function formatXML(source) {
  const text = source.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  const top = { nodes: [] }, open = [top];
  for (const match of text.matchAll(xmlPieces)) {
    const raw = match[0], start = match.index, end = start + raw.length, parent = open.at(-1);
    if (raw.startsWith('</')) Object.assign(open.pop(), { close: tidyTag(raw), inner: start });
    else if (/^<[^!?]/.test(raw)) {
      const element = { tag: tidyTag(raw), nodes: [], outer: end };
      parent.nodes.push(element);
      if (!raw.endsWith('/>')) open.push(element);
    } else parent.nodes.push({ raw, content: raw.startsWith('<![CDATA[') || raw[0] !== '<' && /[^ \t\n]/.test(raw), layout: raw[0] !== '<' });
  }
  // A list of what is still to be written instead of recursion, so that deeply nested files work.
  const shown = nodes => nodes.filter(node => !node.layout || node.content).reverse();
  const lines = [], waiting = shown(top.nodes).map(node => [node, 0]);
  while (waiting.length) {
    const [node, depth] = waiting.pop(), pad = '  '.repeat(depth);
    if (typeof node === 'string') lines.push(pad + node);
    else if (node.raw !== undefined) lines.push(pad + node.raw);
    else if (node.close === undefined) lines.push(pad + node.tag);
    else if (preserves(node.tag) || node.nodes.some(child => child.content) || !node.nodes.some(child => child.tag)) lines.push(pad + node.tag + text.slice(node.outer, node.inner) + node.close);
    else {
      lines.push(pad + node.tag);
      waiting.push([node.close, depth]);
      for (const child of shown(node.nodes)) waiting.push([child, depth + 1]);
    }
  }
  return lines.join('\n');
}
