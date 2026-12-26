// Quoting for values that go into generated commands and files, one function per format,
// and reading of pasted shell commands. No page access.
//
// readCommand(..., { variables: true }) and pathWords() return words in which the parts a shell
// fills in ($HOME, $(pwd), a leading ~, *) are enclosed in two characters that text never contains.
// shellQuote() and composeQuote() keep those parts working, and typed() gives the plain text back.
import { pieceReader } from './pieces.js';
const OPEN = '\uFDD0', CLOSE = '\uFDD1';
const live = text => OPEN + text + CLOSE;
const pieces = word => String(word).split(/(\uFDD0[^\uFDD1]*\uFDD1)/).filter(Boolean)
  .map(text => text[0] === OPEN ? { text: text.slice(1, -1), live: true } : { text, live: false });
export const typed = word => String(word).replace(/[\uFDD0\uFDD1]/g, '');
/** The text of a word without the parts a shell fills in. */
export const fixedText = word => pieces(word).filter(piece => !piece.live).map(piece => piece.text).join('');
export const shellParts = word => pieces(word).filter(piece => piece.live && piece.text[0] !== '~').map(piece => piece.text);

// --- Reading ---
const escapes = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };
/** The text between $' and ', with escapes such as \n, \x41, \303\274 and \u00e9 replaced. Octal and \x codes are UTF-8 bytes. */
export function ansiText(source) {
  let out = '', bytes = [];
  const flush = () => { if (bytes.length) out += new TextDecoder('utf-8', { ignoreBOM: true }).decode(Uint8Array.from(bytes)); bytes = []; };
  for (const [part, octal, hex, short, long, control, other] of source.matchAll(/\\([0-7]{1,3})|\\x([\da-f]{1,2})|\\u([\da-f]{1,4})|\\U([\da-f]{1,8})|\\c([^])|\\([^])|[^\\]+|\\/gi)) {
    if (octal || hex) { bytes.push((octal ? parseInt(octal, 8) : parseInt(hex, 16)) & 255); continue; }
    flush();
    if (short) out += String.fromCharCode(parseInt(short, 16));
    else if (long) { const code = parseInt(long, 16); out += code > 0x10ffff ? '\ufffd' : String.fromCodePoint(code); }
    else if (control) out += String.fromCharCode(control.toUpperCase().charCodeAt(0) & 31);
    else out += other ? escapes[other] ?? part : part;
  }
  flush();
  return out;
}
const unclosed = mark => new Error(`The command has an opening ${mark} without a closing one.`);
// For each place of a text, the next closing bracket that belongs to one opened in front of that place. Quoted parts and what stands
// behind a backslash are skipped. The table is made once from the end of the text, because a text can have thousands of opening
// brackets, and none of them needs to have an end.
function closingPlaces(source, open, close) {
  const none = source.length, places = new Int32Array(none + 2).fill(none), quotes = { "'": none, '"': none };
  for (let i = none - 1; i >= 0; i--) {
    const char = source[i];
    if (char === '\\') places[i] = places[i + 2];
    else if (open === '(' && char in quotes) { places[i] = quotes[char] < none ? places[quotes[char] + 1] : none; quotes[char] = i; }
    else if (char === open) places[i] = places[i + 1] < none ? places[places[i + 1] + 1] : none;
    else places[i] = char === close ? i : places[i + 1];
  }
  return places;
}
let latest = { source: null };
// The end of a $(...) or ${...} whose bracket stands at `from`, with nested brackets and quotes skipped.
function closing(source, from, open, close) {
  if (latest.source !== source) latest = { source };
  const end = (latest[open] ??= closingPlaces(source, open, close))[from + 1];
  if (end >= source.length) throw unclosed(source[from - 1] + open);
  return end + 1;
}
function shellPart(source, at) {
  if (source[at] !== '`' && source[at] !== '$') { const end = closing(source, at + 1, '(', ')'); return { text: source.slice(at, end), end }; } // <(...) and >(...)
  if (source[at] === '`') {
    let end = at + 1;
    while (end < source.length && source[end] !== '`') end += source[end] === '\\' ? 2 : 1;
    if (end >= source.length) throw unclosed('`');
    return { text: `$(${source.slice(at + 1, end).trim()})`, end: end + 1 };
  }
  const next = source[at + 1];
  const end = next === '(' ? closing(source, at + 1, '(', ')') : next === '{' ? closing(source, at + 1, '{', '}') : at + 1 + (/^[A-Za-z_]\w*/.exec(source.slice(at + 1, at + 256))?.[0].length || 0);
  return end > at + 1 ? { text: source.slice(at, end), end } : null;
}
// `#optional` and $( ) hold no command, so a shell puts nothing in their place.
const runsNothing = ({ text }) => text.startsWith('$(') && !text.slice(2, -1).replace(/^[^\S\r\n\u2028\u2029]*#.*$/gm, '').trim();
// What a shell replaces with file names, and the {a,b} and {1..3} forms, which it does itself for any text.
export const braces = /\{(?:(?=[\w.*?/-]*,)[\w.,*?/-]*|\w+\.\.\w+)\}/;
export const wildcards = new RegExp(`[*?]+|\\[[!^]?(?:\\[:\\w+:\\]|[\\w.,-])+\\]|${braces.source}`);
// The backslashes of a Windows path without quotes stay. Such a path starts with a drive, a dot, a variable such as %CD%, or \\name\.
const windowsPath = /(?:^|[=:,])(?:[A-Za-z]:(?:[\\/][^:,=]*)?|(?:\.\.?|\\\\[\w.?-]+|%\w+%|\$(?:PWD|HOME|\(pwd\)|\{(?:PWD|HOME)\}|env:\w+|\{env:\w+\}))(?:\\[^:,=]*)?)$/i;
// Whether a backslash after `tail` belongs to such a path. `doubled` means that the word writes its backslashes as \\, for a shell.
function inWindowsPath(tail, next, doubled) {
  const path = windowsPath.exec(typed(tail))?.[0];
  if (path === undefined) return false;
  if (/^[\p{L}\p{N}_.%@:,-]/u.test(next)) return true;
  if (doubled || /^(?:["'\\/]|`(?![\r\n]))/.test(next)) return false;
  // C:\ and C:\app\ may end with it. C:/My\ Files is written for a shell, and $PWD\ at a line end continues the line.
  return path.includes('\\') || /^[=:,]?[a-z]:$/i.test(path) || !path.includes('/') && /^(?:[ \t]+(?![ \t\r\n])|$)/.test(next);
}
/**
 * Reads the first command of a pasted text the way a shell does: quotes, $'...', backslashes,
 * continued lines, comments and redirects. Returns its words, the text after it from the operator
 * or line break on (`rest`), the variables and $(...) parts it uses, which stay as typed, and its
 * `redirects`, such as 2>/dev/null. Line breaks before the position `through` do not end it. `globs`
 * is a pattern such as `wildcards` for parts that keep their meaning outside quotes. With `cmd`, a
 * command written for the Windows command prompt, such as curl ^"http://x/^", is read by its rules.
 * With `groups`, the brackets of (a; b) are not part of the words, and a closing one ends the command.
 * Backslashes stay in Windows paths, and everywhere in a command that wraps its lines with ` or ^,
 * which `windows` stands for. The first wrapped line outside quotes decides.
 */
export function readCommand(source, { variables = false, argumentsOnly = false, through = 0, globs, cmd = false, groups = false, windows } = {}) {
  const words = [], used = new Set(), redirects = [], documents = [], glob = globs && new RegExp(globs, 'y');
  let word = null, tail = '', quoted = false, doubled, address = false, redirect = null, brackets = 0, i = 0;
  const add = text => { word = (word ?? '') + text; tail = (tail + text).slice(-300); }; // `tail` is the end of the word.
  const finish = () => {
    if (word !== null && redirect) {
      redirects.push(source.slice(redirect.from, i));
      if (redirect.document) documents.push(typed(word));
      redirect = null;
    } else if (word !== null) words.push(word);
    word = null; tail = ''; quoted = address = false; doubled = undefined; brackets = 0;
  };
  const addPart = part => { if (runsNothing(part)) { i = part.end; return; } if (!redirect) used.add(part.text); add(variables ? live(part.text) : part.text); i = part.end; };
  while (i < source.length) {
    const char = source[i], after = source.slice(i, i + 80);
    if (glob) glob.lastIndex = i;
    const wrap = /^(?:\\[ \t]*|[`^])(?:\r\n?|\n)/.exec(after);
    if (char === '\\' && inWindowsPath(tail, after.slice(1), doubled)) {
      add(char); doubled ??= false;
      i += 1 + (/^[ \t]*(?:\r\n?|\n)(?=[ \t]+\S)/.exec(after.slice(1))?.[0].length || 0); // At a line end it also continues the line.
    } else if (wrap) { // Also the line ends of PowerShell (`) and cmd (^).
      if (char === '\\') windows ??= false;
      else if (windows === undefined) return readCommand(source, { variables, argumentsOnly, through, globs, cmd, groups, windows: true });
      i += wrap[0].length;
    }
    else if (cmd && /^\^["&|<>]/.test(after)) return readCmd(source, through);
    else if (char === '\\' && windows && !/^\\(?:"|'')/.test(after)) { add(char); i++; } // But 'it'\''s' is meant for a shell.
    else if (/^\\\\[\w.?-]+\\[\w.]/.test(after) && /(?:^|[=:,])$/.test(tail) && !/(?:^|[=:,])[A-Za-z]:$/.test(tail)) { add('\\\\'); doubled ??= false; i += 2; } // \\name\folder
    else if (char === '\\') { if (source[i + 1] === '\\') doubled ??= true; if (i + 1 < source.length) add(source[i + 1]); quoted = true; i += 2; }
    else if (char === "'") {
      const end = source.indexOf("'", i + 1);
      if (end < 0) throw unclosed("'");
      add(source.slice(i + 1, end)); quoted = true; i = end + 1;
    } else if (after.startsWith("$'")) {
      let end = i + 2;
      while (end < source.length && source[end] !== "'") end += source[end] === '\\' ? 2 : 1;
      if (end >= source.length) throw unclosed("$'");
      add(ansiText(source.slice(i + 2, end))); quoted = true; i = end + 1;
    } else if (char === '"' || after.startsWith('$"')) {
      add(''); quoted = true; i += char === '"' ? 1 : 2;
      while (source[i] !== '"') {
        if (i >= source.length) throw unclosed('"');
        const inner = source[i], next = source[i + 1];
        if (inner === '\\' && next === '\n') i += 2;
        else if (inner === '\\' && next === '\r') i += source[i + 2] === '\n' ? 3 : 2;
        // "C:\app\" ends here. Its last backslash does not make the quote part of the text.
        else if (inner === '\\' && next === '"' && !doubled && /^(?:[\s:,]|$)/.test(source.slice(i + 2, i + 3)) && inWindowsPath(tail, '')) { add(inner); i++; break; }
        else if (inner === '\\' && next && (windows ? '"' : '$`"\\').includes(next)) { if (next === '\\') doubled ??= true; add(next); i += 2; }
        else {
          const part = inner === '$' || inner === '`' ? shellPart(source, i) : null;
          if (part) addPart(part); else { add(inner); i++; }
        }
      }
      i++;
    } else if (char === '$' || char === '`') {
      const part = shellPart(source, i);
      if (part) addPart(part); else { add(char); i++; }
    } else if (/[\r\n]/.test(char)) {
      finish();
      // The lines of a <<EOF text belong to the command.
      for (const name of documents.splice(0)) i += new RegExp(`^[^]*?[\\r\\n]\\t*${name.replace(/[^\w]/g, '\\$&')}(?=[\\r\\n]|$)`).exec(source.slice(i))?.[0].length ?? source.length - i;
      // No command starts with a dash, so such a line belongs to this one even without a backslash.
      const next = !argumentsOnly && i >= through && words.length && /^\s*([^\s-])?/.exec(source.slice(i));
      if (next?.[1]) break;
      i += next ? next[0].length : 1;
    } else if (/\s/.test(char)) { finish(); i++; }
    else if (char === '#' && word === null) { while (i < source.length && !/[\r\n]/.test(source[i])) i++; }
    else if (glob?.test(source)) { add(live(source.slice(i, glob.lastIndex))); i = glob.lastIndex; }
    else if (!argumentsOnly && /^[<>]\(/.test(after)) addPart(shellPart(source, i));
    else if (char === '<' && /^<[A-Za-z](?:[\w-]| +(?! |\d*>))*>/.test(after)) { const name = /^<[^>]*>/.exec(after)[0]; add(name); i += name.length; } // A placeholder such as <your token>, but not <input >output or <input 2>&1.
    // An address typed without quotes. A shell would stop at the &, which nobody wants here.
    else if (char === '&' && /^&[\w%[]/.test(after) && (address ||= /:\/\/(?<!:\/\/\S*?:\/\/)\S*\?/.test(word || ''))) { add(char); i++; }
    else if (!argumentsOnly && /^(?:&>|[<>])/.test(after)) {
      const digits = char !== '&' && !quoted && !redirect && /^\d+$/.test(word || '') ? word.length : 0;
      if (digits) word = null;
      finish();
      const [mark] = /^(?:&>>?|<<<|<<-?|[<>]&|<>|>>|>\||[<>])[ \t]*/.exec(after);
      redirect = { from: i - digits, document: /^<<-?\s*$/.test(mark) };
      i += mark.length;
    } else if (!argumentsOnly && ';|&'.includes(char)) break;
    else if (groups && char === '(' && word === null) i++;
    else if (groups && char === ')' && !brackets) break;
    else if (char === '~' && word === null && variables && /^~[\w.-]*(?=[\s/]|$)/.test(after)) { const home = /^~[\w.-]*\/?/.exec(after)[0]; add(live(home)); i += home.length; }
    else { if (char === '(') brackets++; else if (char === ')') brackets--; add(char); i++; }
  }
  finish();
  return { words, rest: source.slice(i), variables: [...used], redirects };
}
// The same for the Windows command prompt: ^ before a character makes it ordinary, also a quote or a
// line break. The program then splits the line itself, where \" stands for a quote.
function readCmd(source, through) {
  const words = [];
  let line = '', quoted = false, i = 0;
  for (; i < source.length; i++) {
    const char = source[i];
    if (char === '^' && !quoted) {
      const wrap = /^\r?\n/.exec(source.slice(i + 1, i + 3))?.[0].length || 0;
      i += wrap;
      if (wrap && !/[\r\n]/.test(source[i + 1] || '')) continue;
      i += source[i + 1] === '\r' && source[i + 2] === '\n' ? 2 : 1;
      line += source[i] ?? '';
    } else if (!quoted && '&|<>'.includes(char)) break;
    else if (!quoted && /[\r\n]/.test(char)) {
      const next = i >= through && line.trim() && /^\s*([^\s-])?/.exec(source.slice(i));
      if (next?.[1]) break;
      if (next) i += next[0].length - 1;
      line += ' ';
    }
    else { if (char === '"') quoted = !quoted; line += char; }
  }
  let word = null, inside = false;
  const add = text => { word = (word ?? '') + text; };
  for (let j = 0; j < line.length; j++) {
    const char = line[j];
    if (char === '\\') {
      const count = /^\\+/.exec(line.slice(j))[0].length, quote = line[j + count] === '"';
      add('\\'.repeat(quote ? count >> 1 : count) + (quote && count % 2 ? '"' : ''));
      j += count - (quote && count % 2 ? 0 : 1);
    } else if (char === '"') { add(''); if (inside && line[j + 1] === '"') { add('"'); j++; } else inside = !inside; }
    else if (/[ \t]/.test(char) && !inside) { if (word !== null) words.push(word); word = null; }
    else add(char);
  }
  if (inside) throw unclosed('"');
  if (word !== null) words.push(word);
  return { words, rest: source.slice(i), variables: [], redirects: [] };
}
/** Splits a field that holds only arguments. Line breaks separate words, and ; | & < > are ordinary characters, because no second command can follow. */
export const shellSplit = (source, options) => readCommand(source, { ...options, argumentsOnly: true }).words;

// --- Shell ---
const singleQuoted = text => "'" + text.replaceAll("'", "'\\''") + "'";
/** One argument for a POSIX shell, always in single quotes. */
export const shellSingle = value => singleQuoted(typed(value));
/**
 * The first words of a curl command: the program, the method and the address, for [].join(). With -X HEAD curl would wait
 * for a body that never comes. Without --globoff it gives [ ] { } in the address a meaning of their own.
 */
export function curlStart(method, url) {
  const address = url.trim().replace(/[\s\x00-\x1f\x7f]/g, encodeURIComponent);
  return [`curl${/[[\]{}]/.test(address) ? ' --globoff' : ''} ${method === 'HEAD' ? '--head' : '-X ' + method}`, shellSingle(address)];
}
/** One argument for a POSIX shell, quoted when it has to be. */
export const shellQuote = value => pieces(value).map(piece => piece.live ? (/^[~*?[{<>]/.test(piece.text) ? piece.text : `"${piece.text}"`) : /^[\w@%+=:,./-]+$/.test(piece.text) ? piece.text : singleQuoted(piece.text)).join('') || "''";
/** Marks a leading ~/, $HOME, $PWD or $(pwd) of a path, so that quoting keeps it working, and the parts that match `globs`. */
export function pathWord(value, { globs } = {}) {
  const start = /^(?:~[\w.-]*(?:\/|$)|(?:\$HOME|\$PWD|\$\{HOME\}|\$\{PWD\}|\$\(pwd\)|`pwd`)(?=[/:]|$))/.exec(value)?.[0] || '', rest = value.slice(start.length);
  return (start && live(start.replace('`pwd`', '$(pwd)'))) + (globs ? rest.replace(new RegExp(globs, 'g'), live) : rest);
}
/**
 * Takes the variables that a shell and Compose both fill in, $NAME and ${NAME:-text}, out of a typed value, so that the rest can be checked:
 * `text` has one of the characters \uFDD2 to \uFDEF in the place of each. restore() puts them back, as parts that shellQuote() and composeQuote()
 * keep working. With `inPath`, $NAME counts only between two slashes or colons, because $ can be part of a folder name.
 */
export function takeVariables(value, { inPath = false } = {}) {
  const found = [], isEdge = char => !char || ':/\\'.includes(char);
  let text = '';
  for (let i = 0; i < value.length;) {
    let part = null;
    if (value[i] === '$' && found.length < 30) try { part = shellPart(value, i); } catch { /* Without its closing bracket it is no variable. */ }
    const isName = part && /^\$\w+$/.test(part.text) && (!inPath || isEdge(value[i - 1]) && isEdge(value[part.end]));
    if (isName || part && composeVariable.test(part.text)) { text += String.fromCharCode(0xfdd2 + found.push(part.text) - 1); i = part.end; } else text += value[i++];
  }
  return { text, restore: part => part.replace(/[\uFDD2-\uFDEF]/g, char => live(found[char.charCodeAt(0) - 0xfdd2] ?? '')) };
}
const quotes = `(?:"(?:[^"\\\\]|\\\\[^])*"|'[^']*')`;
const allQuoted = new RegExp(`^${quotes}(?:\\s+${quotes})*$`), partQuoted = new RegExp(`(?:^|[/:])${quotes}(?=[/*?[{]|$)|\\\\[\\s'"()&;$<>|*?[]`);
/**
 * The words that a typed path stands for. It is one word, spaces included, unless the text is already
 * written for a shell: "/a b/", /a/"b c"/*.jpg, /a\ b/, or several paths that are each in quotes.
 */
export function pathWords(value, options) {
  const several = allQuoted.test(value);
  if (several || partQuoted.test(value)) {
    let words = [];
    try { words = readCommand(value, { ...options, variables: true, argumentsOnly: true }).words; } catch { /* A quote without its partner is part of the name. */ }
    if (several || words.length === 1) return words.map(word => word[0] === '~' ? pathWord(word) : word);
  }
  return [pathWord(value, options)];
}
/** A path for a POSIX shell. A leading ~/ or $HOME/ keeps its meaning, and quotes around the path are not part of it. */
export const shellPath = value => { const words = pathWords(value); return shellQuote(words.length === 1 ? words[0] : pathWord(value)); };
/** A typed name without the quotes around it, for a format that adds its own. */
export const unquoted = value => new RegExp(`^${quotes}$`).test(value) ? readCommand(value, { argumentsOnly: true }).words[0] : value;

// --- YAML and Compose ---
/** Text as a double-quoted YAML string. */
export const yamlString = value => JSON.stringify(String(value)).replace(/[\x7f-\x9f\u2028\u2029\ufeff\ufffe\uffff]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
// Words that YAML 1.1 or 1.2 readers turn into something other than text.
const notText = /^(?:null|true|false|yes|no|on|off|y|n|[-+]?[\d_]*(?:\.[\d_]*)?(?:e[-+]?\d+)?|[-+]?0[box][\da-f_]+|[-+]?\.(?:inf|nan)|\d{4}-\d\d?-\d\d?|[-+]?\d[\d_]*(?::[0-5]?\d)+(?:\.\d*)?)$/i;
/** Text as a YAML value or key: bare when that is unambiguous, otherwise in double quotes. */
export const yamlQuote = value => /^[\w./](?:[\w./:-]*[\w./-])?$/.test(value) && !notText.test(value) ? String(value) : yamlString(value);
const composeVariable = /^\$\{\w+(?::?[-?+][^]*)?\}$/;
/** Text for a Compose file before YAML quoting. Typed $ signs are doubled, shell variables stay variables. */
export const composeText = word => pieces(word).map(piece => {
  if (!piece.live) return piece.text.replaceAll('$', '$$$$');
  if (piece.text[0] === '~') return piece.text;
  const variable = piece.text.replace(/^\$\(\s*pwd\s*\)$/, '${PWD}').replace(/^\$(\w+)$/, '$${$1}');
  return composeVariable.test(variable) ? variable : piece.text.replaceAll('$', '$$$$');
}).join('');
export const composeQuote = word => yamlQuote(composeText(word));
/** True for a $(...) or ${...} form that a shell understands and Compose does not. */
export const shellOnly = part => !/^\$\(\s*pwd\s*\)$|^\$\w+$/.test(part) && !composeVariable.test(part);

// --- Other files ---
/** The right side of a .env line. Values with a single quote use double quotes and backslashes. */
export function envQuote(value) {
  if (/^[^\s#'"`$\\](?:[^\r\n#'"`$\\]*[^\s#'"`$\\])?$/.test(value) || value === '') return value;
  if (!value.includes("'")) return `'${value}'`;
  return '"' + value.replace(/[\\"$]/g, '\\$&').replaceAll('\n', '\\n').replaceAll('\r', '\\r') + '"';
}
/** Free text in a unit file. A % that starts no specifier such as %h is doubled. */
export const systemdText = value => value.replace(/%(?![A-Za-z%])/g, '%%');
const systemdQuoted = pieceReader(closed => `${closed(String.raw`"((?:[^"\\]|\\[^])*)`, '"')}|${closed(String.raw`'((?:[^'\\]|\\[^])*)`, "'")}`);
const systemdPlain = text => ansiText(systemdQuoted.replace(text, (_, double, single) => double ?? single).replace(/\\([\\s])/g, (pair, char) => char === 's' ? ' ' : pair));
/**
 * The right side of Environment= for a line KEY=value. Spaces belong to the value. A line that is
 * written for systemd, such as "A=1" "B=2 3" or A=1 B=2, keeps its separate variables.
 */
export function systemdEnvironment(line) {
  const text = line.trim(), parts = [];
  const between = text.replace(/(?:"(?:[^"\\]|\\[^])*"|'(?:[^'\\]|\\[^])*'|\\[^]|[^\s"'\\])+/g, part => { parts.push(part); return ''; });
  const names = parts.map(part => /^([A-Za-z_]\w*)=/.exec(systemdPlain(part))?.[1]);
  // Lower-case names after the first word are more likely part of the value, as in DSN=host=db port=5432.
  const several = parts.length > 1 && !between.trim() && names.every(Boolean) && (/^(?:\w+=)?["']/.test(parts[0]) || names.every(name => name === name.toUpperCase()));
  const unwrap = part => /^(?:"(?:[^"\\]|\\[^])*"|'(?:[^'\\]|\\[^])*')$/.test(part) ? systemdPlain(part) : part;
  const one = part => {
    const match = /^([A-Za-z_]\w*)=([^]*)$/.exec(several ? systemdPlain(part) : unwrap(part));
    if (!match) throw new Error(`"${text}" is not an environment line. Write KEY=value.`);
    const assignment = `${match[1]}=${several ? match[2] : unwrap(match[2])}`.replaceAll('%', '%%');
    return /[\s"'\\]/.test(assignment) ? '"' + assignment.replace(/["\\]/g, '\\$&').replaceAll('\n', '\\n').replaceAll('\t', '\\t').replaceAll('\r', '\\r') + '"' : assignment;
  };
  return (several ? parts : [text]).map(one).join(' ');
}
/** One value in ssh_config. */
export const sshQuote = value => value === '' || /[\s"'#]|\\(?:["'\\]|$)/.test(value) ? '"' + value.replace(/["\\]/g, '\\$&') + '"' : value;
/** Options that ssh reads as a whole line. Quotes and backslashes in them belong to the value. */
export const sshWholeLine = new Set(['proxycommand', 'remotecommand', 'localcommand', 'knownhostscommand', 'proxyjump']);
/** The reverse of sshQuote. Also reads the other forms of ssh: 'a b' and a\\ b. */
export const sshUnquote = value => /^"(?:[^"\\]|\\[^])*"$|^'(?:[^'\\]|\\[^])*'$/.test(value) ? value.slice(1, -1).replace(/\\(["'\\])/g, '$1') : value.replace(/\\([ "'\\])/g, '$1');
/** TXT data for a zone file: quoted strings of at most 255 bytes. Text that is already written as quoted strings, also in parentheses, keeps them. */
export function zoneText(value) {
  let bytes = new TextEncoder().encode(value);
  const written = /^((?:[\s()]*"(?:[^"\\]|\\[^])*")+)[\s()]*(?:;.*)?$/.exec(value)?.[1].match(/"(?:[^"\\]|\\[^])*"/g);
  if (written) {
    const strings = written.map(text => zoneBytes(text.slice(1, -1)));
    if (strings.every(string => string.length <= 255)) return written.join(' ');
    bytes = strings.flat();
  }
  const out = [];
  for (let i = 0; i < bytes.length || !i; i += 255) out.push('"' + Array.from(bytes.slice(i, i + 255), byte => byte === 34 || byte === 92 ? '\\' + String.fromCharCode(byte) : byte < 32 || byte > 126 ? '\\' + String(byte).padStart(3, '0') : String.fromCharCode(byte)).join('') + '"');
  return out.join(' ');
}
const zoneBytes = text => [...text.matchAll(/\\(\d{3})|\\?([^])/gu)].flatMap(([, code, char]) => code ? [Number(code) & 255] : [...new TextEncoder().encode(char)]);
