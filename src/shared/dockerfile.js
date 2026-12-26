// Reading a Dockerfile the way docker build does, and the checks of Dockerfile Linter. No page access.

/**
 * The instructions of a Dockerfile as { line, name, args, flags, heredocs }. Continued lines are
 * joined, comment lines are left out, and the text of a <<EOF block belongs to its instruction. `open` is what is wrong
 * with a block that is never closed, and `escape` the character that continues a line.
 */
export function readDockerfile(source) {
  const all = source.replace(/\r\n?/g, '\n').split('\n'), out = [];
  let escape = '\\';
  // Block names with no closing line further down.
  const unclosed = new Set();
  // Parser directives stand before everything else. "escape" changes the character that continues a line.
  for (const line of all) {
    const directive = /^\s*#\s*(\w+)\s*=\s*(\S+)\s*$/.exec(line);
    if (!directive) break;
    if (directive[1].toLowerCase() === 'escape' && directive[2] === '`') escape = '`';
  }
  const wrapped = escape === '`' ? /`[ \t]*$/ : /\\[ \t]*$/;
  const skipped = line => /^\s*(?:#|$)/.test(line);
  for (let i = 0; i < all.length; i++) {
    if (skipped(all[i])) continue;
    const line = i + 1;
    let joined = '';
    for (; i < all.length; i++) {
      if (joined && skipped(all[i])) continue;
      if (!wrapped.test(all[i])) { joined += all[i]; break; }
      joined += all[i].replace(wrapped, '');
    }
    // Trimmed first, because a pattern for the spaces at both ends takes very long with many spaces in between.
    const [, word, rest] = /^(\S+)\s*([^]*)$/.exec(joined.trim()) || [];
    if (!word) continue;
    let name = word.toUpperCase(), args = rest;
    const onbuild = name === 'ONBUILD';
    if (onbuild) { const inner = /^(\S+)\s*([^]*)$/.exec(args); name = inner?.[1].toUpperCase() || ''; args = inner?.[2] || ''; }
    const flags = [];
    for (let flag; (flag = /^--\S+(?:\s+|$)/.exec(args));) { flags.push(flag[0].trim()); args = args.slice(flag[0].length); }
    const heredocs = [];
    let open;
    if (/^(?:RUN|COPY|ADD)$/.test(name)) {
      // A word that starts with << names a block, with any characters. Quotes around the name are not part of it.
      for (const [word] of args.matchAll(/(?:"(?:\\.|[^"\\])*"|'[^']*'|\\.|[^\s"'\\])+/g)) {
        const [, dash, written] = /^\d*<<(-?)([^<]+)$/.exec(word) || [];
        if (!written || unclosed.has(written)) continue;
        const end = written.replace(/"((?:\\.|[^"\\])*)"|'([^']*)'|\\(.)/g, (part, double, single, escaped) => double ?? single ?? escaped);
        const closes = text => (dash ? text.replace(/^\t+/, '') : text) === end;
        // docker build refuses a block that is never closed. Its lines are read as instructions here.
        let close = i + 1;
        while (close < all.length && !closes(all[close])) close++;
        if (close === all.length) {
          unclosed.add(written);
          // 1<<2 and $((1 <<n)) are numbers.
          if (!/^\d+$/.test(end) && !args.includes('((')) open ??= neverClosed(all, i, dash, end);
          continue;
        }
        heredocs.push(all.slice(i + 1, close).join('\n'));
        i = close;
      }
    }
    out.push({ line, name, args, flags, heredocs, onbuild, open, escape });
  }
  return out;
}
// What to say about a block behind line `at` that no line closes. The closing word may be there with blanks around it.
function neverClosed(all, at, dash, end) {
  const start = `The text block that begins with <<${dash}${end} is never closed.`, near = all.findIndex((text, i) => i > at && text.trim() === end);
  if (near < 0) return `${start} Write ${end} on a line of its own behind it.`;
  const [front, behind] = all[near].split(end);
  if (!dash && !behind && /^\t+$/.test(front)) return `${start} Line ${near + 1} has a tab in front of ${end}. Take it away, or begin the block with <<-${end}.`;
  const wrong = dash ? front.replace(/^\t+/, '') : front, kind = /^ +$/.test(wrong + behind) ? 'spaces' : /^\t+$/.test(wrong + behind) ? 'tabs' : 'spaces and tabs';
  return `${start} Line ${near + 1} has ${kind} ${wrong && behind ? 'around' : behind ? 'behind' : 'in front of'} ${end}. Take them away.${dash && wrong ? ' Behind <<- only tabs may stand in front of it.' : ''}`;
}

// The words of the exec form ["a","b"], or null.
function execForm(args) {
  if (!args.startsWith('[')) return null;
  try { const words = JSON.parse(args); return Array.isArray(words) && words.every(word => typeof word === 'string') ? words : null; } catch { return null; }
}

// A <<EOF or <<-'EOF' that opens a here-document: the dash and the word that closes it.
const opensText = /<<(-?)[ \t]*((?:"[^"\n]*"|'[^'\n]*'|\\.|[^\s"'\\;&|<>()`])+)/y;

// Words that open or close a group of commands, or stand before a command of one. Read only where a command starts.
const keyword = /\s*(\{|\}|!|time|then|do|done|else|elif|fi|for|select|while|until|if|case|esac|coproc(?:\s+\w+(?=\s+[{(]))?|function\s+[\w.:-]+)(?=[\s;&|<>()]|$)/y;
const opens = { '{': '{', for: 'do', select: 'do', while: 'do', until: 'do', if: 'if', case: 'case' };
const closes = { '}': '{', done: 'do', fi: 'if', esac: 'case' };
const functionName = header => (/(?:^|[\s(])([\w.:-]+)\s*\(\s*\)$/.exec(header) || /^function\s+([\w.:-]+)$/.exec(header))?.[1];
// The program a command runs, without keywords, brackets and variables set before it.
const withoutKeywords = command => command.trimStart().replace(/^(?:(?:!|\{|\(|then|do|else|elif|if|while|until)(?=[\s(])\s*|\()*/, '');
const programOf = command => command.replace(/^(?:(?:!|\{|\(|then|do|else|elif|if|while|until)(?=[\s(])\s*|\(|\w+=\S*\s+)*/, '').split(/[\s;)<>]/, 1)[0];
const downloadWord = /(?:^|[\s($/`])(?:curl|wget)(?:\.exe)?\s/;

// The index of the ) that closes the $( at `from`, or -1. Quoted text in between is skipped.
function substitutionEnd(text, from, level = 0) {
  for (let i = from + 1, depth = 0; i < text.length && level < 20; i++) {
    const char = text[i];
    if (char === '\\') i++;
    else if (char === "'") { i = text.indexOf(char, i + 1); if (i < 0) break; }
    else if (char === '"') {
      while (++i < text.length && text[i] !== '"') {
        if (text[i] === '\\') i++;
        else if (text[i] === '$' && text[i + 1] === '(') { i = substitutionEnd(text, i, level + 1); if (i < 0) return -1; }
      }
    } else if (char === '(') depth++;
    else if (char === ')' && !--depth) return i;
  }
  return -1;
}

// NAME= in front of the ( of a list.
const isList = /(?:^|[\s(])\w+(?:\[[^\]]*\])?\+?=$/;
// The words of a command without their quotes, and what $( ) and backticks run inside its double quotes. `within` is the
// innermost bracket around the last part of a word: 'run' for $( ), <( ) and backticks, 'list' for NAME=( ), or 'group'.
// `inside` is true for a word that begins in a bracket.
function quotedWords(command) {
  const words = [], substituted = [], brackets = [];
  let word = null;
  for (let i = 0; i < command.length; i++) {
    let char = command[i];
    if (/\s/.test(char)) { word = null; continue; }
    if (!word) words.push(word = { text: '', quoted: false, inside: brackets.length > 0, within: brackets.at(-1) });
    if (char === "'") {
      const end = command.indexOf("'", i + 1), stop = end < 0 ? command.length : end;
      word.text += command.slice(i + 1, stop);
      word.quoted = true;
      i = stop;
    } else if (char === '"') {
      word.quoted = true;
      while (++i < command.length && (char = command[i]) !== '"') {
        if (char === '\\' && /["\\$`]/.test(command[i + 1])) word.text += command[++i];
        else if (char === '`' || char === '$' && command[i + 1] === '(') {
          let end = char === '`' ? command.indexOf('`', i + 1) : substitutionEnd(command, i);
          if (end < 0) end = command.length;
          substituted.push(command.slice(i + (char === '`' ? 1 : 2), end));
          word.text += command.slice(i, end + 1);
          i = end;
        } else word.text += char;
      }
    } else {
      if (char === '(') brackets.push(/[$<>]/.test(command[i - 1]) ? 'run' : command[i - 1] === '=' && isList.test(word.text.slice(-200)) ? 'list' : 'group');
      else if (char === ')') brackets.pop();
      else if (char === '`') { if (brackets.at(-1) === 'ticks') brackets.pop(); else brackets.push('ticks'); }
      if (char === '(' || char === '`') word.within = brackets.at(-1) === 'ticks' ? 'run' : brackets.at(-1);
      word.text += char === '\\' ? command[++i] ?? '' : char;
    }
  }
  return { words, substituted };
}

// Programs that start the command after them. The letters are their options with a value of their own.
const starters = { sudo: 'CDghpRrTtUu', doas: 'Cu', env: 'uC', exec: 'a', command: '', nohup: '', timeout: 'ks', nice: 'n', ionice: 'cnpPu', stdbuf: 'ioe', setsid: '', time: 'fo', busybox: '', coproc: '', xargs: 'adEILnPs' };
const longWithValue = /^--(?:user|group|unset|chdir|signal|kill-after|adjustment|class|classdata|input|output|error|arg-file|delimiter|max-(?:args|chars|lines|procs))$/;
// Other programs that run a script from a file or from their input: `code` are their options with the program itself or
// that only check a file, and `value` those with a separate value.
const shells = /^(?:ba|da|z|a|k|mk|c|tc|fi)?sh$/;
const python = { code: /^-[^-WX]*[cm]/, value: /^-[^-]*[WX]$/ }, node = { code: /^(?:-[^-rC]*[epc]|--(?:eval|print|check)(?:=|$))/, value: /^(?:-[rC]|--(?:require|import|loader|conditions))$/ };
const powershell = { code: /^-(?:c|command|ec?|encodedcommand)$/i, value: /^-(?:ex|ep|executionpolicy|wd|workingdirectory|config|configurationname|settingsfile|version|inputformat|outputformat|windowstyle)$/i };
const interpreters = { python, pypy: python, node, nodejs: node, pwsh: powershell, powershell, Rscript: { code: /^-e$/, value: /^$/ }, R: { code: /^(?:-e|CMD)$/, value: /^-g$/ }, perl: { code: /^-[^-iIMmFx]*[eE]/, value: /^-I$/ }, ruby: { code: /^-[^-iIrFCEKWx]*e/, value: /^-[IrCE]$/ }, php: { code: /^-[rRBESl]/, value: /^-[dczt]$/ }, lua: { code: /^-e/, value: /^-l$/ } };
const interpreterOf = name => { const plain = name.replace(/(?<![\d.])[\d.]+$/, ''); return Object.hasOwn(interpreters, plain) ? interpreters[plain] : undefined; };
const isRedirect = word => /^(?:\d*|&)[<>]/.test(word);
// A path without . and .. as seen from a folder. ${NAME} and $NAME are the same, and so are $HOME and ~.
function pathFrom(folder, word) {
  const path = word.replace(/\$\{(\w+)\}/g, '$$$1').replace(/^\$HOME(?=\/|$)/, '~').replace(/^(?:\$PWD|\$\(pwd\)|`pwd`)(?=\/|$)/, '.'), parts = [];
  const whole = /^[/~$]/.test(path) || !folder ? path : folder + '/' + path, fixed = whole.startsWith('/');
  for (const part of whole.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') parts.push(part);
    else if (parts.length && !/^(?:\.\.$|[$~])/.test(parts.at(-1))) parts.pop();
    else if (!fixed) parts.push(part);
  }
  return (fixed ? '/' : '') + parts.join('/');
}
// The folders in which a shell looks for a program that is started by its name.
const programFolders = ['/usr/local/sbin', '/usr/local/bin', '/usr/sbin', '/usr/bin', '/sbin', '/bin', '~/.local/bin', '~/bin'];
// What the commands of a script know: `files` and `variables` that hold a download, the `folders` in which the script may be,
// more folders for programs from PATH=, the `values` that a loop gives to its variable, and a `journal` of changed variables,
// because ( ) and $( ) take their changes back.
const startOf = (files, folder) => ({ variables: new Set(), files, folders: [folder], paths: [], visited: [], values: new Map(), journal: [] });
/**
 * The program that a command runs in the end, also behind sudo, env, exec, nohup, timeout and the like, as
 * { name, program, args, shell, file, stdin, inline, input }: its name without and with the folder, whether it is a shell,
 * the file that it runs, whether it reads its commands from the standard input, and whether an interpreter such as python
 * gets them as an option. `input` is set behind xargs, to the text of -I in whose place the input is put, or to ''.
 */
function programCall(command) {
  const parts = quotedWords(withoutKeywords(command)).words, words = parts.map(word => word.text), last = words.length - 1;
  // The bracket of a group that ends here.
  if (last >= 0) words[last] = words[last].replace(/^([^(`]*?)(?<![)`])[)`]+$/, '$1');
  let at = 0, name = '', input;
  const skipRedirect = () => { at += /[<>]&?$/.test(words[at]) ? 2 : 1; };
  for (; at < words.length; at++) {
    while (at < words.length && (isRedirect(words[at]) || /^\w+=/.test(words[at]))) {
      if (isRedirect(words[at])) { skipRedirect(); continue; }
      // NAME=$(a b) is one value.
      do at++; while (parts[at]?.inside);
    }
    name = (words[at] ?? '').replace(/^.*\//, '').replace(/\.exe$/, '');
    const withValue = Object.hasOwn(starters, name) ? starters[name] : null;
    if (withValue === null) break;
    // "command -v sh" only says where sh is.
    if (name === 'command' && /^-p?[vV]/.test(words[at + 1])) break;
    if (name === 'xargs') input = '';
    while (/^-/.test(words[at + 1] ?? '')) {
      const option = words[++at];
      if (option === '--') break;
      if (name === 'xargs' && /^(?:-I|-i|--replace)/.test(option)) input = option.replace(/^(?:-[Ii]|--replace=?)/, '') || (option === '-I' ? words[at + 1] : '{}');
      const letter = option.startsWith('--') ? -1 : [...option].findIndex((char, i) => i && withValue.includes(char));
      if (letter > 0 ? letter === option.length - 1 : longWithValue.test(option)) at++;
    }
    if (name === 'timeout') at++;
  }
  const program = words[at] ?? '', args = words.slice(at + 1), shell = shells.test(name), interpreter = interpreterOf(name), reads = shell || interpreter || name === '.' || name === 'source';
  if (!reads) return { name, program, args, shell, input };
  const call = { name, args, shell, input };
  let file, stdin = shell || Boolean(interpreter);
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (isRedirect(word)) {
      const [, sign, target] = /^((?:\d*|&)[<>]+&?)([^]*)$/.exec(word);
      if (/^0?<$/.test(sign)) { file = target || args[i + 1]; stdin = false; }
      if (!target) i++;
    // PowerShell reads its commands from the input with -Command -.
    } else if (interpreter?.code.test(word)) return { ...call, stdin: args[i + 1] === '-', inline: true };
    else if (interpreter?.value.test(word)) i++;
    else if (shell && /^[-+][a-zA-Z]+$/.test(word)) {
      if (/^-[a-zA-Z]*s/.test(word)) return { ...call, stdin: true };
      if (/^-[a-zA-Z]*c/.test(word)) return { ...call, stdin: false };
      if (/[oO]$/.test(word)) i++;
    } else if (!shell && !interpreter || !/^--?./.test(word)) {
      if (/^(?:-|\/dev\/stdin|\/dev\/fd\/0|\/proc\/self\/fd\/0)$/.test(word)) return { ...call, stdin: true };
      return { ...call, file: word, stdin: false };
    }
  }
  return { ...call, file, stdin };
}
// The files that curl or wget saves to, from the words after its name.
function savedFiles({ name, args }) {
  if (name !== 'curl' && name !== 'wget') return [];
  const letter = name === 'curl' ? 'o' : 'O', long = name === 'curl' ? '--output' : '--output-document', saved = [];
  let named = name === 'wget', folder = '';
  for (let i = 0; i < args.length; i++) {
    const word = args[i], [, option, value] = /^(--output-dir|--directory-prefix|-P)=?([^]*)$/.exec(word) ?? [];
    if (option && (option === '--output-dir') === (name === 'curl')) folder = value || args[++i] || '';
    else if (word === long) saved.push(args[++i]);
    else if (word.startsWith(long + '=')) saved.push(word.slice(long.length + 1));
    else if (name === 'curl' && (/^-[a-zA-Z#]*O/.test(word) || word === '--remote-name')) named = true;
    else if (/^-[a-zA-Z#]/.test(word) && word.includes(letter)) saved.push(word.slice(word.indexOf(letter) + 1) || args[++i]);
  }
  // Without a name of its own the file gets the last part of the address.
  if (named && !saved.length) for (const word of args) if (/^[^-<>].*\//.test(word)) saved.push(word.replace(/[?#](?<![?#].*?[?#]).*$/, '').replace(/^.*\//, ''));
  // wget saves to the name behind -O as it stands.
  const inFolder = folder && !(name === 'wget' && !named) ? folder + '/' : '';
  return saved.filter(file => file && file !== '-').map(file => inFolder + file);
}
// What cp, mv, install and ln copy: { from, into, folder }. `folder` is true when `into` is one for certain, and false when
// it is the new name for certain.
const copyValues = { cp: 'tS', mv: 'tS', ln: 'tS', install: 'tSmog' };
function copiedFiles({ name, args }) {
  if (!Object.hasOwn(copyValues, name)) return null;
  const from = [];
  let into, folder;
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (isRedirect(word)) { if (/[<>]&?$/.test(word)) i++; continue; }
    const [, target] = /^--target-directory(?:=([^]*))?$/.exec(word) ?? [];
    if (word.startsWith('--target-directory')) { into = target ?? args[++i]; folder = true; }
    else if (word === '--no-target-directory') folder = false;
    else if (/^--(?:mode|owner|group|suffix)$/.test(word)) i++;
    else if (/^-[^-]/.test(word)) {
      const at = [...word].findIndex((char, i) => i && copyValues[name].includes(char)), value = at > 0 ? word.slice(at + 1) || args[++i] : '';
      if (word[at] === 't') { into = value; folder = true; }
      if (/^-[a-zA-Z]*T/.test(word)) folder = false;
      if (name === 'install' && /^-[a-zA-Z]*d/.test(word)) return null;
    } else if (!word.startsWith('--')) from.push(word);
  }
  into ??= from.pop();
  if (!into || !from.length) return null;
  if (from.length > 1 || /(?:^|\/)\.{0,2}$/.test(into)) folder = true;
  return { from, into, folder };
}
// Programs that write out what they read, whole or changed.
const filters = /^(?:cat|tac|tee|g?zcat|gunzip|gzip|bzcat|bunzip2|bzip2|xzcat|unxz|xz|zstdcat|unzstd|zstd|base64|sed|tr|[efz]?grep|g?awk|head|tail|cut|sort|uniq|dos2unix|envsubst|iconv|pv)$/;
// A pattern such as *.sh, and whether a path fits it. A * does not reach over a /, and no path is longer than 4096 bytes.
const isPattern = text => /[*?]/.test(text);
function fitsPart(pattern, name) {
  let at = 0, i = 0, star = -1, from = 0;
  while (i < name.length) {
    if (pattern[at] === '*') { star = at++; from = i; }
    else if (at < pattern.length && (pattern[at] === '?' || pattern[at] === name[i])) { at++; i++; }
    else if (star >= 0) { at = star + 1; i = ++from; }
    else return false;
  }
  return /^\**$/.test(pattern.slice(at));
}
function fits(pattern, path) {
  if (pattern.length > 4096 || path.length > 4096) return false;
  const parts = pattern.split('/'), names = path.split('/');
  return parts.length === names.length && parts.every((part, i) => fitsPart(part, names[i]));
}
// What find looks at, and the commands that it runs with each file in place of {}.
function foundFiles({ name, args }) {
  if (name !== 'find') return null;
  const first = args.findIndex(word => /^(?:-[^-]|[!(])/.test(word) && !/^-[HLPDO]/.test(word)), runs = [];
  // With "-name a -o -name b" both names count, otherwise the first.
  let names = [];
  for (let i = first < 0 ? args.length : first; i < args.length; i++) {
    if (/^-i?name$/.test(args[i])) names.push([args[i + 1] ?? '', args[i++] === '-iname']);
    else if (/^-(?:exec|ok)(?:dir)?$/.test(args[i])) {
      const end = args.findIndex((word, at) => at > i && /^[;+]$/.test(word)), to = end < 0 ? args.length : end;
      runs.push(args.slice(i + 1, to));
      i = to;
    }
  }
  if (!args.includes('-o')) names = names.slice(0, 1);
  const from = (first < 0 ? args : args.slice(0, first)).filter(word => !/^-/.test(word) && !isRedirect(word));
  return { from: from.length ? from : ['.'], names, runs };
}
const quoteWord = word => /^[\w./:=~$+,@%-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
// Commands that compare a file with its checksum or signature.
const verifies = /\b(?:sha\d*|md5|b2)sum\b|\bshasum\b|\bopenssl\s+dgst\b|\b(?:gpgv|cosign|minisign)\b/;
// NAME=, also behind export and the like, and what stands behind it: a $( ) or `, or another variable.
const assignment = /^(?:(?:export|local|readonly|declare|typeset)(?:\s+-\w+)*\s+)?(\w+)=(["']?)(?:(\$\(|`)|\$\{?(\w+)\}?\2(?=\s|$))?/;

// The scripts that a command hands to a shell in quotes: sh -c, sh <<<, su -c, ssh, eval, and $( ) in double quotes.
function innerScripts(command) {
  if (!/["']|<<<|\beval\b|\s-[a-zA-Z]*c\s/.test(command)) return [];
  const { words, substituted } = quotedWords(command);
  // echo and printf only write their words, and the words of a list are only stored. What $( ) among them runs is run.
  const scripts = [...substituted], writes = /^(?:echo|printf)$/.test(programOf(command));
  for (let at = 0; at < words.length; at++) {
    if (words[at].quoted || words[at].within === 'list' || writes && words[at].within !== 'run') continue;
    const program = words[at].text.replace(/^.*[/(`]/, '').replace(/\.exe$/, '');
    if (program === 'eval') { scripts.push(words.slice(at + 1).map(word => word.text).join(' ')); break; }
    // ssh runs the words after the host in a shell on the other computer.
    if (program === 'ssh') { for (const word of words.slice(at + 1)) if (word.quoted) scripts.push(word.text.replace(/^--command=/, '')); break; }
    // python3 -c "$(curl ...)" runs what comes out of the $( ).
    const interpreter = interpreterOf(program);
    if (interpreter) {
      const code = words.findIndex((word, i) => i > at && interpreter.code.test(word.text)), text = words[code + 1]?.text ?? '';
      if (code > 0 && /^(?:\$\(|`)/.test(text)) scripts.push(text);
      continue;
    }
    const shell = shells.test(program);
    if (!shell && program !== 'su' && program !== 'runuser') continue;
    for (let i = at + 1; i < words.length; i++) {
      const word = words[i].text;
      if (/^-[a-zA-Z]*c$|^--(?:session-)?command$/.test(word)) { scripts.push(words[words[i + 1]?.text === '--' ? i + 2 : i + 1]?.text ?? ''); at = i; break; }
      if (/^--(?:session-)?command=/.test(word)) scripts.push(word.slice(word.indexOf('=') + 1));
      else if (word.startsWith('<<<')) scripts.push(word.slice(3) || (words[i + 1]?.text ?? ''));
      else if (/^[-+][a-zA-Z]*[oO]$/.test(word)) i++;
      // What follows the file that a shell runs belongs to that file. su takes the user before -c.
      else if (shell ? !/^[-+]/.test(word) : word === 'su' || word === 'runuser') break;
    }
  }
  return scripts.filter(Boolean);
}

// Programs whose result decides about the command behind &&.
const tests = /^(?:\[\[?|test|command|which|type|hash|grep|false)$/;
// One script cut at ; && || and line breaks into pipelines, and those at | into commands. `inText` is set for the text of a here-document.
// A pipeline has `from`, the first command whose output holds a download, and `inner`, the pipelines of its quoted scripts.
// It has `fed` when it stands in a group that a download is piped into, `piped` when a shell reads the download, and
// `run` when a shell gets it in another way. `fed` is set for a script whose commands read the download, such as that of
// sh -c behind a pipe.
function cut(script, inText, level, known, fed) {
  const out = [Object.assign([], { fed })], text = script.replace(/\\\n/g, ' ');
  let part = '', quote = '';
  // Here-documents opened on the current line, the text of those read, and closing words that no later line has.
  const opened = [], texts = [], unclosed = new Set();
  // The groups { } ( ) loops and conditions that are open. A pipe after one takes the output of all its commands.
  const groups = [], functions = new Set();
  // Groups ( ) that closed in the current part, whose changes end behind its last command, and whether the current command
  // may be left out, as behind || or "[ ... ] &&".
  const leaving = [];
  let perhaps = false;
  // How far keywords of the part are read, whether a group that closed in it downloads, and the command before it.
  // Reading `part` again and again would take long in a long command, so `text` is read between `begin` and `i` instead.
  let begin = 0, i = 0, read = 0, held = false, last = '', ran = '', commands = 0;
  const near = length => text.slice(i - Math.min(length, part.length, i), i);
  // Where the innermost command begins: behind keywords, the pattern of a branch of case and ( or $(. `former` is the
  // command before it, `closed` the ) behind that one, `remark` a comment, and `idle` the command that no keyword can go on.
  let start = 0, former = 0, closed = -1, remark = -1, idle = -1;
  // The text of that command, or its last characters.
  const own = (length = Infinity) => { const to = remark >= begin ? remark : i; return text.slice(Math.max(start, begin, to - length), to); };
  const begins = at => { if (/[^\s)}]/.test(text.slice(Math.max(start, begin), at))) former = Math.max(start, begin); start = at; };
  const close = at => {
    for (const group of groups.splice(at)) {
      // The changes of $(cd x) alone are none, because its only command is no command of this script.
      if (group.type === '(' && !group.stays && (group.ends || group.command !== commands) && text.slice(group.start, i).trim()) leaving.push(group);
      if (group.type === '(') {
        const inside = text.slice(group.command === commands ? group.start : begin, i);
        group.downloads ||= downloadWord.test(' ' + inside) || group.fed && filters.test(programOf(inside.trimStart()));
      }
      if (group.variable) assign(group.variable, group.downloads);
      if (group.runs && group.downloads) out.at(-1).run = true;
      // Defining a function runs nothing. Calling it gives the output of its download.
      if (group.downloads) { if (group.name) functions.add(group.name); else held = true; }
    }
  };
  const open = group => {
    if (groups.length >= 100) return;
    // The commands of a group after a pipe read what comes out of it, and their output counts as a part of it.
    const pipeline = out.at(-1), downloads = pipeline.from !== undefined;
    groups.push({ ...group, start: i + 1, command: commands, downloads, fed: downloads || !pipeline.length && pipeline.fed, mark: known.journal.length, folders: known.folders });
  };
  // Only outside of groups is it certain that a variable gets its new value.
  const assign = (name, downloads) => {
    const had = known.variables.has(name);
    if (had === Boolean(downloads) || had && groups.length) return;
    known.journal.push({ name, had });
    if (had) known.variables.delete(name); else known.variables.add(name);
  };
  // Takes back what a subshell changed since `mark`. `variable` is the one that its output went to.
  const leave = ({ mark, folders, variable }) => {
    const kept = [];
    for (const change of known.journal.splice(mark).reverse()) {
      if (change.name === variable) kept.push(change);
      else if (change.had) known.variables.add(change.name); else known.variables.delete(change.name);
    }
    known.journal.push(...kept);
    known.folders = folders;
  };
  // A word with the values that a loop gives to its variable, and the paths of the downloads that a word names.
  const valuesOf = word => {
    const name = known.values.size > 0 && [...word.matchAll(/\$\{?(\w+)\}?/g)].find(([, name]) => known.values.has(name));
    return name ? [word, ...known.values.get(name[1]).map(value => word.replace(name[0], () => value))] : [word];
  };
  const heldBy = word => known.files.size === 0 ? [] : valuesOf(word).flatMap(one => known.folders.flatMap(folder => {
    const path = pathFrom(folder, one);
    return known.files.has(path) ? [path] : isPattern(path) && known.files.size < 200 ? [...known.files].filter(file => fits(path, file)) : [];
  }));
  const holds = word => heldBy(word).length > 0;
  const inPath = name => known.files.size > 0 && Boolean(name) && !name.includes('/') && [...programFolders, ...known.paths].some(folder => known.files.has(folder + '/' + name));
  // Whether a command runs a file that holds a download, or $NAME in a script that a shell was given in quotes.
  const runsHeld = (run, call) => call.file ? holds(call.file) || !interpreterOf(call.name) && inPath(call.file) : (/^\$|\//.test(call.program) ? holds(call.program) : inPath(call.program)) || level > 0 && known.variables.has(/^\$\{?(\w+)\}?(?=\s|$)/.exec(run)?.[1]);
  // Whether a command runs what is piped into it. xargs puts the words of its input behind the command, or in the place
  // that -I names.
  const takesInput = ({ program, args, shell, file, stdin, input }) => Boolean(stdin) || Boolean(input) && ([program, file].includes(input) || shell && args.some(word => word.includes(input)));
  // Whether the current command is certain to be run, and in this shell.
  const isCertain = () => !perhaps && groups.every(group => group.type === '(' || group.type === '{' && !group.name);
  // A path that grows with each command would take long, so a very deep one is no longer followed.
  const enter = next => { known.folders = [...new Set(isCertain() ? next : [...known.folders, ...next])].slice(-8).map(folder => folder.length > 300 ? '$PWD' : folder); };
  const keywords = () => {
    if (idle === commands) return;
    read = Math.max(read, begin);
    for (let found; keyword.lastIndex = read, (found = keyword.exec(text)) && keyword.lastIndex <= i;) {
      const word = found[1], header = () => text.slice(Math.max(begin, found.index - 300), found.index).trim();
      read = keyword.lastIndex;
      // The words after for, select and case are no command.
      if (!/^(?:for|select|case)$/.test(word)) begins(read);
      if (opens[word]) open({ type: opens[word], name: word === '{' && groups.length < 100 ? functionName(header() || last) : undefined });
      else if (closes[word]) { const at = groups.findLastIndex(group => group.type === closes[word]); if (at >= 0) close(at); }
    }
  };
  // Whether the first <( ) of a command is the script that a shell runs.
  let looked = -1;
  const takesFile = () => {
    if (looked === Math.max(start, begin) || groups.at(-1)?.list) return false;
    looked = Math.max(start, begin);
    const call = programCall(own().slice(0, -1));
    return 'stdin' in call && !call.file && !call.inline;
  };
  const bracket = char => {
    keywords();
    if (char === '(') {
      const before = near(300), mine = own(300), substitutes = before.endsWith('$'), list = isList.test(before), inCase = groups.at(-1)?.type === 'case';
      open({
        // The words of a list are no commands, and neither they nor the (a) of a case branch end what a command changes.
        type: '(', list, stays: list || inCase && /(?:;[;&]&?|\sin)\s*$/.test(text.slice(Math.max(0, i - 200), i)), captures: substitutes || /[<>]$/.test(before),
        variable: substitutes ? /(?:^|[\s(])(\w+)=\$$/.exec(before)?.[1] : undefined,
        // sh -c "$(curl ...)", eval $(curl ...) and sh <(curl ...)
        runs: substitutes ? level > 0 && i - begin < 300 && !withoutKeywords(mine).slice(0, -1).trim() || /(?:^|\s)eval\s+\$$/.test(before) : before.endsWith('<') && takesFile(),
        // A command, or a word such as then, can follow the ) of ( ... ), of name() and of a pattern (a), but not that of $( ).
        ends: /^\s*(?:(?:function\s+)?[^\s()<>$"'`=]+\s*)?$/.test(mine) || inCase && /\sin\s*$/.test(mine), outer: Math.max(start, begin),
      });
      if (list) idle = commands; else { begins(i + 1); idle = -1; }
    } else {
      // The ) after a pattern of case closes nothing.
      const at = groups.findLastIndex(group => group.type === '(' || group.type === 'case'), group = groups[at];
      if (group?.captures && group.command === commands && !group.list) {
        // The only command of $( ) or <( ), which finish() sees as a part of the command around it.
        const run = text.slice(Math.max(start, begin, group.start), i), call = programCall(run);
        if (runsHeld(run.trim(), call)) out.at(-1).run = true;
        if (call.name === 'cat' && call.args.some(holds)) group.downloads = true;
      } else if (group?.captures && !group.list) {
        // The last of several commands.
        const run = text.slice(Math.max(start, begin), i), call = programCall(run), pipeline = out.at(-1);
        if (pipeline.from !== undefined && takesInput(call)) pipeline.piped = true;
        if (runsHeld(run.trim(), call)) pipeline.run = true;
      }
      if (group?.type === '(') close(at);
      const ends = group?.type !== '(' || group.ends;
      idle = ends ? -1 : commands;
      // Behind $( ) the command around it goes on, unless its first words are in an earlier part.
      if (group?.list) { start = former = i + 1; closed = -1; }
      else if (!ends && group.outer >= begin) start = group.outer;
      else { begins(i + 1); closed = i; }
    }
    part += char;
    read = i + 1;
  };
  // Runs a script that belongs to the current command. What it changes outside of files is taken back.
  const inFolder = (folder, script, fed) => {
    const before = { mark: known.journal.length, folders: known.folders };
    if (folder !== undefined) known.folders = [folder];
    const lists = pipelines(script, level + 1, known, fed);
    leave(before);
    return lists;
  };
  // The downloads that find finds, and those that a command names whose output is piped on.
  const search = one => {
    const found = foundFiles(one);
    if (!found) return [];
    const tops = known.folders.flatMap(folder => found.from.flatMap(valuesOf).map(from => pathFrom(folder, from)));
    return [...known.files].filter(file => tops.some(top => !top && !/^[/~$]/.test(file) || file === top || file.startsWith(top.replace(/\/$/, '') + '/')) && (!found.names.length || found.names.some(([name, anyCase]) => { const base = file.replace(/^.*\//, ''); return anyCase ? fits(name.toLowerCase(), base.toLowerCase()) : fits(name, base); }))).slice(0, 20);
  };
  const namedBy = feeds => {
    const from = programCall(feeds);
    if (from.name === 'find') return search(from);
    if (from.name !== 'ls') return /^(?:echo|printf)$/.test(from.name) ? from.args.flatMap(heldBy).slice(0, 20) : [];
    // ls writes the names in a folder without the folder.
    const places = from.args.filter(word => !/^-/.test(word) && !isRedirect(word));
    return (places.length ? places : ['.']).flatMap(place => { const files = heldBy(place); return files.length ? files : heldBy(place.replace(/(?<!\/)\/*$/, '/*')).map(file => file.replace(/^.*\//, '')); }).slice(0, 20);
  };
  // The commands that find -exec runs with a download, and those that xargs runs with the name of one.
  const withFiles = (call, feeds) => {
    const path = file => /^[/~$]/.test(file) ? file : './' + file;
    const put = (words, mark, file) => words.some(word => word.includes(mark)) ? words.map(word => quoteWord(word.replaceAll(mark, () => path(file)))).join(' ') : `${words.map(quoteWord).join(' ')} ${quoteWord(path(file))}`;
    if (call.name === 'find') return foundFiles(call).runs.filter(words => words.some(word => word.includes('{}'))).flatMap(words => search(call).map(file => put(words, '{}', file)));
    if (call.input === undefined || !feeds) return [];
    return namedBy(feeds).map(file => put([call.program ?? call.name, ...call.args], call.input || '{}', file));
  };
  const finish = command => {
    keywords();
    let run = own();
    // Behind the ) or } of a group there is no command, or only where its output goes.
    if (/^\s*(?:(?:\d*|&)[<>][^]*)?$/.test(run) && former >= begin) run = closed > former ? text.slice(former, closed) + ' ' + text.slice(closed + 1, i) : text.slice(former, i);
    run = run.trim();
    const pipeline = out.at(-1);
    pipeline.push(command);
    // What echo or printf pipes into a shell, here or over ssh, is run as well.
    const call = programCall(run), feeds = pipeline.length > 1 && ran, typedIn = feeds && /^(?:echo|printf)$/.test(programOf(feeds)) && (call.shell && call.input === undefined || /^(?:.*\/)?ssh$/.test(programOf(run)));
    const first = pipeline.length === 1, reads = pipeline.from < pipeline.length - 1 || first && pipeline.fed;
    const scripts = [...innerScripts(command).map(script => [script, reads]), ...typedIn ? quotedWords(feeds).words.filter(word => word.quoted).map(word => [word.text]) : []];
    const inShell = programOf(run) !== 'eval', inner = level < 8 ? scripts.flatMap(([script, fed]) => inShell ? inFolder(undefined, script, fed) : pipelines(script, level + 1, known, fed)) : [];
    if (inner.length) (pipeline.inner ??= []).push(...inner);
    const { name, args } = call;
    // With -c a shell takes its commands from the argument, and the download is only what those read.
    if (takesInput(call) && reads) pipeline.piped = true;
    if (runsHeld(run, call)) pipeline.run = true;
    if (name === 'for' && args[1] === 'in') known.values.set(args[0], args.slice(2, 52));
    // ls *.sh | while read name
    if (name === 'read' && feeds && known.files.size) {
      const names = [];
      for (let i = 0; i < args.length && !isRedirect(args[i]); i++) if (!args[i].startsWith('-')) names.push(args[i]); else if (/^-[ers]*[adinNptu]$/.test(args[i])) i++;
      for (const one of names.length ? names : ['REPLY']) known.values.set(one, namedBy(feeds));
    }
    if (known.files.size && level < 8) for (const script of withFiles(call, feeds)) if (howRun(inFolder('', script))) pipeline.run = true;
    if (first && (name === 'cd' || name === 'pushd')) {
      const target = args.find(word => !/^-./.test(word) && !isRedirect(word)), before = known.folders;
      enter(target === '-' ? known.visited.at(-1) ?? before : before.map(folder => pathFrom(folder, target ?? '~')));
      known.visited = [...known.visited.slice(-20), before];
    } else if (first && name === 'popd') enter((isCertain() ? known.visited.pop() : known.visited.at(-1)) ?? known.folders);
    const [, path] = /^(?:export\s+)?PATH=(\S+)/.exec(run) ?? [];
    if (path) known.paths = [...known.paths, ...path.replace(/["']/g, '').split(':').slice(0, 50).filter(folder => folder && folder !== '$PATH').map(folder => pathFrom(known.folders.at(-1), folder))].slice(-50);
    const [, variable, , substitution, other] = assignment.exec(withoutKeywords(run)) || [];
    // The $( ) of NAME=$(...) is a group, and close() has looked at it.
    if (variable) known.values.delete(variable);
    if (variable && !(substitution === '$(' && !/=["']/.test(run))) assign(variable, substitution ? downloadWord.test(command) : known.variables.has(other));
    const repeats = name === 'echo' || name === 'printf' ? known.variables.size && args.some(word => [...word.matchAll(/\$\{?(\w+)/g)].some(([, name]) => known.variables.has(name)))
      : filters.test(name) && (args.some(holds) || first && pipeline.fed);
    if (held || downloadWord.test(command) || repeats || functions.size && functions.has(programOf(run)) || inner.some(list => list.from !== undefined)) {
      pipeline.from ??= pipeline.length - 1;
      if (groups.length) groups.at(-1).downloads = true;
    // These write their own words and pass nothing on.
    } else if (name === 'echo' || name === 'printf') pipeline.from = undefined;
    const copies = known.files.size ? copiedFiles(call) : null;
    if (copies) {
      const certain = isCertain();
      for (const folder of known.folders) for (const one of copies.from) {
        const from = pathFrom(folder, one), into = pathFrom(folder, copies.into), inside = into.replace(/\/$/, '') + '/' + from.replace(/^.*\//, '');
        const targets = copies.folder === true ? [inside] : copies.folder === false ? [into] : [into, inside];
        // The files of a folder go along with it.
        const held = known.files.has(from) ? [''] : known.files.size < 200 ? [...known.files].filter(file => file.startsWith(from + '/')).map(file => file.slice(from.length)) : [];
        for (const rest of held) {
          for (const target of targets) known.files.add(target + rest);
          if (name === 'mv' && certain && !targets.includes(from)) known.files.delete(from + rest);
        }
        // Another file replaces the download.
        if (!held.length && certain) for (const target of targets) known.files.delete(target);
      }
    }
    // gunzip f.gz writes f.
    if (/^(?:gunzip|bunzip2|unxz|unzstd)$/.test(name) || /^(?:gzip|bzip2|xz|zstd)$/.test(name) && args.some(word => /^(?:-[a-zA-Z]*d|--(?:decompress|uncompress)$)/.test(word))) for (const word of args) if (/\.(?:gz|bz2|xz|zst)$/.test(word) && holds(word)) for (const folder of known.folders) known.files.add(pathFrom(folder, word.replace(/\.\w+$/, '')));
    const written = [];
    args.forEach((word, i) => { const [, target] = /^1?>>?([^>&]*)$/.exec(word) || []; if (target !== undefined) written.push([target || args[i + 1] || '', word.includes('>>')]); });
    if (verifies.test(command) || name.startsWith('gpg') && command.includes('--verify')) known.files.clear();
    else if (pipeline.from !== undefined) {
      const saved = savedFiles(call);
      if (name === 'tee') saved.push(...args.filter(word => !/^[-<>]/.test(word)));
      saved.push(...written.map(([file]) => file));
      for (const file of saved.flatMap(valuesOf)) for (const folder of known.folders) known.files.add(pathFrom(folder, file));
    // "echo x > f" replaces a download.
    } else if (known.files.size && isCertain()) for (const [file, added] of written) if (!added) for (const folder of known.folders) known.files.delete(pathFrom(folder, file));
    last = command;
    ran = run;
  };
  const end = list => {
    const command = part.trim();
    if (command) finish(command);
    for (const group of leaving.splice(0)) leave(group);
    part = '';
    commands++;
    held = false;
    if (!list) return;
    if (out.at(-1).length) out.push([]);
    out.at(-1).fed = groups.length ? groups.at(-1).fed : fed;
    if (!texts.length) return;
    const next = out.pop();
    for (const body of texts.splice(0)) for (const one of cut(body, true, level, known, fed)) out.push(one);
    out.push(next);
  };
  // Takes the text of the opened here-documents out of the script. Returns the line break after the last closing word.
  const skipTexts = from => {
    for (const { dash, word } of opened.splice(0)) {
      if (unclosed.has(word)) continue;
      let at = from + 1, stop;
      for (; at <= text.length; at = stop + 1) {
        stop = text.indexOf('\n', at);
        if (stop < 0) stop = text.length;
        const line = text.slice(at, stop);
        if ((dash ? line.replace(/^\t+/, '') : line) === word) break;
      }
      // Without a closing line the rest is read as commands.
      if (at > text.length) { unclosed.add(word); continue; }
      texts.push(text.slice(from + 1, at));
      from = stop;
    }
    return from;
  };
  // In a here-document a quote counts when it closes on its own line. An apostrophe in a sentence does not.
  const opensQuote = (char, at) => { const next = text.indexOf(char, at + 1); return !inText || next > 0 && !text.slice(at + 1, next).includes('\n'); };
  // "$(cat <<EOF" opens one inside quotes. Only the end of a long part is searched for the "$(".
  const substituting = before => before.lastIndexOf('$(') > before.lastIndexOf(')');
  // $( ) and backticks in double quotes can hold quotes of their own, so each is taken as one piece. Not with a
  // here-document inside, whose text is read line by line. Returns where the piece ends, or -1.
  let matched = true;
  const piece = (at, inList = false) => {
    const tick = text[at] === '`';
    if (!tick && !(matched && (inList ? /[$<>]/ : /\$/).test(text[at]) && text[at + 1] === '(')) return -1;
    const end = tick ? text.indexOf('`', at + 1) : substitutionEnd(text, at);
    // Without a closing bracket the search is not repeated for each later "$(".
    if (end < 0) { if (!tick) matched = false; return -1; }
    const inside = text.slice(at, end);
    return /(?<!<)<<(?!<)/.test(inside) || inText && inside.includes('\n') ? -1 : end;
  };
  // The words of a list are no commands, but those in $( ), <( ) and backticks between them are. Returns where they end.
  const substitution = at => {
    const end = piece(at, true);
    if (end < 0) return -1;
    if (level < 8) {
      const lists = inFolder(undefined, text.slice(text[at] === '`' ? at + 1 : at + 2, end));
      (out.at(-1).inner ??= []).push(...lists);
      if (lists.some(list => list.from !== undefined)) held = true;
    }
    return end;
  };
  for (; i < text.length; i++) {
    const char = text[i];
    if (!part) begin = i;
    if (char === '<' && text[i + 1] === '<' && text[i + 2] !== '<' && text[i - 1] !== '<' && (!quote || quote === '"' && substituting(near(200)))) {
      opensText.lastIndex = i;
      const found = opensText.exec(text);
      if (found) {
        opened.push({ dash: found[1], word: found[2].replace(/["'\\]/g, '') });
        part += found[0];
        i += found[0].length - 1;
        continue;
      }
    }
    const after = char === '\n' && opened.length ? skipTexts(i) : i;
    if (char === '\\' && quote !== "'") { part += char + (text[++i] ?? ''); continue; }
    if (quote) {
      const end = quote === '"' ? piece(i) : -1;
      if (end > 0) { part += text.slice(i, end + 1); i = end; continue; }
      part += char;
      if (char === quote) quote = '';
    }
    else if ((char === '"' || char === "'") && opensQuote(char, i)) { quote = char; part += char; }
    else if (/[$<>`]/.test(char) && groups.at(-1)?.list) { const from = i, end = substitution(i); if (end > 0) i = end; part += text.slice(from, i + 1); }
    else if (char === '#' && /^\s?$/.test(near(1))) { if (remark < begin || !part) remark = i; while (i + 1 < text.length && text[i + 1] !== '\n') i++; continue; }
    // A line break directly after | does not end the pipeline.
    else if (char === '\n' && !part.trim() && out.at(-1).length) part = '';
    // A list goes on over line breaks.
    else if (char === '\n' && groups.at(-1)?.list) part += ' ';
    else if (char === '\n' || char === ';') { end(true); perhaps = false; }
    else if (char === '&' && text[i + 1] === '&') { end(true); i++; perhaps ||= tests.test(programOf(ran)); }
    else if (char === '|' && text[i + 1] === '|') { end(true); i++; perhaps = true; }
    // |& pipes the error output along.
    else if (char === '|') { end(false); if (text[i + 1] === '&') i++; }
    else if (char === '&' && !/[<>]/.test(near(1)) && text[i + 1] !== '>') end(true);
    else if (char === '(' || char === ')') bracket(char);
    else part += char;
    if (after > i) i = after;
  }
  end(true);
  return out.filter(list => list.length);
}

// The commands of a shell script as lists of pipelines: [[first, second], [third]]. Quoted text stays whole.
// The text of a here-document follows the command that reads it, and so does a script given in quotes.
// `known` is shared by scripts that see the same variables or files.
const pipelines = (script, level, known, fed = false) => cut(script, false, level, known, fed).flatMap(list => [list, ...list.inner ?? []]);

const howRun = lists => lists.some(list => list.piped) ? 'piped' : lists.some(list => list.run) ? 'run' : '';
/**
 * How a shell script runs what curl or wget downloads: 'piped' as in curl | sh, 'run' in another way, such as
 * sh -c "$(curl ...)" or a saved file that no command compares with a checksum, or '' when it does not. `files` is a
 * set for the paths of saved files, for scripts that follow each other, and `folder` the one in which the script starts.
 */
export const runsDownload = (script, files = new Set(), folder = '') => howRun(pipelines(script, 0, startOf(files, pathFrom('', folder))));
// Finds a program with its options in front of `command`. Options that lead to another word do so from every program among them.
const runs = (program, option, command) => {
  const starts = new RegExp(`${program}(?=\\s)`, 'g'), rest = new RegExp(`(?:\\s+${option})*(\\s+${command}(?=\\s|$|\\)))?`, 'y');
  return text => {
    let read = 0;
    for (const { 0: name, index } of text.matchAll(starts)) {
      if (index + name.length < read) continue;
      rest.lastIndex = index + name.length;
      if (rest.exec(text)[1]) return true;
      read = rest.lastIndex;
    }
    return false;
  };
};
const aptInstall = runs('(?:^|[\\s(/])apt(?:-get)?', '(?:-[oct]\\s+\\S+|-(?![oct]\\s)\\S+)', 'install');
const apkAdd = runs('(?:^|[\\s(/])apk', '(?:(?:-X|--repository)\\s+\\S+|-(?!(?:X|-repository)\\s)\\S+)', 'add');
const pipInstall = runs('(?<!\\buv )(?:(?:^|[\\s(/])pip3?(?:\\.\\d+)?|(?:^|[\\s(])python[\\d.]*\\s+-m\\s+pip)', '-\\S+', 'install');
// The commands that empty a cache: rm and find, also after then, do or sudo, or the program's own command.
const removes = (path, own) => new RegExp(`^(?:(?:then|do|else|sudo|\\(|\\{)\\s*)*(?:rm|find)\\s[^]*(?:${path})|\\b(?:${own})\\b`);
// Where rm or find empties the cache: the folder itself, a folder above it, or a {a,b} list that names it.
const ends = `(?=$|[\\s"'])`;
const aptCleared = removes(`\\/var\\/lib\\/(?:apt\\/(?:lists|\\*)|apt\\/?\\*?${ends}|\\*${ends}|\\{(?:[^}\\s]*,)?apt[,}])`, 'apt(?:-get)?\\s+(?:dist-clean|distclean)');
const apkCleared = removes(`\\/var\\/cache(?:\\/?${ends}|\\/(?:apk(?=$|[\\s/*"'])|\\*${ends}|\\{(?:[^}\\s]*,)?apk[,}]))`, 'apk\\s+cache\\s+clean');
const pipCleared = removes('(?:\\/root|~|\\$HOME)\\/\\.cache', 'pip3?\\s+cache\\s+purge');
const mounted = (flags, folder) => flags.some(flag => /^--mount=(?=.*\btype=(?:cache|tmpfs)\b)/.test(flag) && folder.test(/(?:target|dst|destination)=([^,]+)/.exec(flag)?.[1].replace(/(?<!\/)\/+$/, '') || ''));

// Package caches that stay in the layer a RUN instruction writes.
function cacheIssues(commands, flags, env) {
  const last = new Map();
  const later = (from, pattern) => (last.get(pattern) ?? last.set(pattern, commands.findLastIndex(command => pattern.test(command))).get(pattern)) > from;
  const issues = new Set();
  commands.forEach((command, at) => {
    if (aptInstall(command) && !mounted(flags, /^\/var\/lib\/apt(?:\/lists)?$/) && !later(at, aptCleared)) issues.add('apt-get install without cleaning /var/lib/apt/lists.');
    if (apkAdd(command) && !/--no-cache\b/.test(command) && !mounted(flags, /^(?:\/var\/cache\/apk|\/etc\/apk\/cache)$/) && !later(at, apkCleared)) issues.add('apk add without --no-cache.');
    if (pipInstall(command) && !/--no-cache-dir\b|\bPIP_NO_CACHE_DIR=["']?(?:1|true|yes|on)\b/i.test(command) && !/^(?:1|true|yes|on)$/i.test(env.PIP_NO_CACHE_DIR ?? '') && !mounted(flags, /^(?:\/root\/\.cache(?:\/pip)?|\/root)$/) && !later(at, pipCleared)) issues.add('pip install without --no-cache-dir.');
  });
  return [...issues];
}

// $VAR, ${VAR}, ${VAR:-word} and ${VAR:+word}. A variable without a known value becomes \0.
const expand = (text, values) => text.replace(/\$(?:\{(\w+)(?!\w)(?::?([-+])([^{}]*)|[^{}]*)\}|(\w+))/g, (all, braced, mark, word, bare) => {
  const value = values[braced || bare];
  if (mark === '-') return value || expand(word, values);
  if (mark === '+') return value ? expand(word, values) : '';
  return value ?? '\0';
});
// The pairs of ARG a=1 b or ENV a="1 2" b=3, and of the old form ENV a 1.
function pairs(args, values, old) {
  if (old && /^\w+\s+[^=]/.test(args)) { const at = args.search(/\s/); return [[args.slice(0, at), expand(args.slice(at).trim(), values)]]; }
  return [...args.matchAll(/(\w+)(?:=("(?:[^"\\]|\\.)*"|'[^']*'|(?:\\.|[^\s\\])*))?/g)].map(([, name, value]) => [name, value === undefined ? undefined : /^'/.test(value) ? value.slice(1, -1) : expand(value.replace(/^"([^]*)"$/, '$1'), values)]);
}

const instructions = ['ADD', 'ARG', 'CMD', 'COPY', 'ENTRYPOINT', 'ENV', 'EXPOSE', 'FROM', 'HEALTHCHECK', 'LABEL', 'MAINTAINER', 'ONBUILD', 'RUN', 'SHELL', 'STOPSIGNAL', 'USER', 'VOLUME', 'WORKDIR'];
// Whether two words differ by one letter, or by two letters that changed places, as FORM and FROM do.
function oneSlip(a, b) {
  let start = 0, end = 0;
  while (start < a.length && a[start] === b[start]) start++;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const [x, y] = [a, b].map(word => word.slice(start, word.length - end));
  return Math.max(x.length, y.length) < 2 || x.length === 2 && x === y[1] + y[0];
}
// cd and dd are programs, not slips of CMD and ADD.
const meantBy = name => /^[CD]D$/.test(name) ? undefined : instructions.find(other => oneSlip(name, other));
// "# syntax=" at the top may name another reader than Docker's own, which can have instructions of its own.
const otherSyntax = source => {
  const image = /^(?:[^\S\n]*#[^\S\n]*\w+[^\S\n]*=[^\n]*\n)*?[^\S\n]*#[^\S\n]*syntax[^\S\n]*=[^\S\n]*(\S+)/i.exec(source)?.[1];
  return image !== undefined && !/(?:^|\/)dockerfile(?:-upstream)?(?:[:@]|$)/.test(image);
};
const MOST_UNKNOWN = 20;

/** The findings of Dockerfile Linter as [where, severity, message]. An "Error" is what docker build stops at. */
export function lintDockerfile(source) {
  if (!source.trim()) throw new Error('Paste a Dockerfile.');
  const issues = [], note = (line, severity, message) => issues.push({ line, severity, message });
  let before = '';
  const globals = {}, stages = [], unknown = [], known = !otherSyntax(source);
  let stage = null, early = null, open = false;
  const newStage = (line, image, parent, name) => {
    stage = { line, image, parent, name, runs: [], env: { ...parent?.env }, args: { ...parent?.args }, files: new Set(parent?.files), folder: parent?.folder ?? '/', user: null, health: false, copies: false };
    stages.push(stage);
  };
  for (const item of readDockerfile(source)) {
    const { line, name, args, flags, heredocs, onbuild, escape } = item;
    // Commands of RUN go on in the next line only behind a \. A command that ends with ; is complete, as is find -exec with
    // its \;, so a slip of an instruction behind it stays one.
    const goesOn = /(?:&&|\|\|?|;)$/.test(before) || /^(?:&&|\|)/.test(name) && Boolean(before), isSlip = /;$/.test(before) && meantBy(name);
    before = /^(?:RUN|CMD|ENTRYPOINT|HEALTHCHECK)$/.test(name) || goesOn ? (args || name).trimEnd() : '';
    if (onbuild && /^(?:FROM|ONBUILD|MAINTAINER)?$/.test(name)) { note(line, 'Error', name ? `${name} cannot stand behind ONBUILD.` : 'The instruction behind ONBUILD is missing.'); continue; }
    // The lines of a block that is never closed are no instructions.
    if (!instructions.includes(name)) {
      if (known && !open) unknown.push({ line, name, escape: goesOn && !isSlip ? escape : '' });
      // What follows a mistyped FROM belongs to its stage, whose image is unknown.
      if (!open && !onbuild && meantBy(name) === 'FROM') newStage(0, '', undefined, /\sas\s+(\S+)$/i.exec(args)?.[1].toLowerCase() ?? '');
      continue;
    }
    if (item.open !== undefined && !open) { open = true; note(line, 'Error', item.open); }
    if (name === 'FROM') {
      const [written = '', as, alias, ...more] = args.split(/\s+/), image = expand(written, globals);
      if (!written) note(line, 'Error', 'The image behind FROM is missing.');
      else if (as !== undefined && (!/^as$/i.test(as) || !alias || more.length)) note(line, 'Error', 'Only AS and one name may stand behind the image of FROM.');
      if (early && !stages.some(other => other.line)) note(early.line, 'Error', `${early.name} stands in front of the first FROM. Only ARG may stand there.`);
      const parent = stages.findLast(other => other.name && other.name === image.toLowerCase());
      newStage(line, image, parent, /^as$/i.test(as) ? alias?.toLowerCase() : '');
      if (!parent && image !== 'scratch' && !image.includes('@')) {
        const last = image.split('/').at(-1), colon = last.indexOf(':');
        if (colon < 0 ? image && !last.includes('\0') : /^(?:latest)?$/i.test(last.slice(colon + 1))) note(line, 'Warning', 'Base image is not pinned to a version.');
      }
      continue;
    }
    // Without a readable FROM the instructions are checked as those of an unknown image, which has no line.
    if (!stage && (name !== 'ARG' || onbuild)) { early = { line, name: onbuild ? 'ONBUILD' : name }; newStage(0, '', undefined, ''); }
    const values = stage ? { ...stage.args, ...stage.env } : globals;
    if (name === 'ARG' || name === 'ENV') {
      if (onbuild) continue;
      for (const [key, value] of pairs(args, values, name === 'ENV')) {
        if (!stage) globals[key] = value;
        else if (name === 'ENV') stage.env[key] = value;
        else stage.args[key] = value ?? globals[key];
      }
    } else if (name === 'RUN') {
      const words = execForm(args);
      // With RUN <<EOF the block is the script. In other commands it is the input of a program.
      // The shell may stand on either side of it: RUN bash <<EOF and RUN <<EOF bash.
      const command = words || !heredocs.length ? args : args.replace(/(?<!\S)\d*<<-?(?:"[^"]*"|'[^']*'|[^\s<"'])+/g, ' ').trim();
      const reads = () => /(?:^|\s|\/)(?:ba|da|z|a|k|mk|c|tc|fi)?sh(?:\s+-\w+)*\s+<</.test(args) || pipelines(command, 0, startOf(new Set(), '')).some(list => { const { shell, stdin } = programCall(list[0]); return shell && stdin; });
      const script = words ? words.join(' ') : !command ? heredocs.join('\n') : heredocs.length && reads() ? [command, ...heredocs].join('\n') : args;
      const lists = pipelines(script, 0, startOf(stage?.files ?? new Set(), stage?.folder ?? '/')), how = howRun(lists);
      if (how) note(line, 'Warning', how === 'piped' ? 'Piping a remote script into a shell or interpreter.' : 'Running a downloaded script or program without checking it.');
      if (stage && !onbuild) stage.runs.push({ line, commands: lists.flat(), flags, env: { ...stage.env } });
    } else if (name === 'ADD') {
      const sources = (execForm(args) || args.split(/\s+/)).slice(0, -1);
      if (stage && !onbuild) stage.copies = true;
      if (!flags.some(flag => flag.startsWith('--checksum=')) && sources.some(from => /^https?:\/\//i.test(from) && !/\.git(?:#|$)/i.test(from))) note(line, 'Warning', 'ADD over HTTP cannot be verified. Download and checksum instead.');
    } else if (!stage || onbuild) continue;
    else if (name === 'COPY') stage.copies = true;
    else if (name === 'WORKDIR') stage.folder = pathFrom(stage.folder, expand(args, values).replace(/["']/g, ''));
    else if (name === 'USER') stage.user = { line, text: expand(args, values) };
    else if (name === 'HEALTHCHECK') stage.health = true;
  }
  for (const { line, name, escape } of unknown.slice(0, MOST_UNKNOWN)) {
    const meant = meantBy(name);
    note(line, 'Error', `${name.length > 40 ? name.slice(0, 40) + '…' : name} is not a Dockerfile instruction.${escape ? ` If it belongs to the command above, that line needs a ${escape} at its end.` : meant ? ` Did you mean ${meant}?` : ''}`);
  }
  if (unknown.length > MOST_UNKNOWN) note(unknown[MOST_UNKNOWN].line, 'Error', `From here on ${unknown.length - MOST_UNKNOWN} more ${unknown.length === MOST_UNKNOWN + 1 ? 'line begins' : 'lines begin'} with a word that is not a Dockerfile instruction.`);
  // The image is the last stage together with the stages it is built from. Other stages are thrown away.
  const chain = [];
  for (let one = stages.at(-1); one; one = one.parent) chain.push(one);
  for (const one of chain) {
    for (const run of one.runs) for (const message of cacheIssues(run.commands, run.flags, run.env)) note(run.line, 'Warning', message);
    if (one.image === 'scratch' && !one.copies) note(one.line, 'Info', 'scratch base: make sure the build copies everything it needs.');
  }
  const user = chain.find(one => one.user)?.user;
  // Docker takes quotes off the user name.
  const userName = user?.text.replace(/["']/g, '') ?? '';
  if (/^\s*(?:root|0+)\s*(?::|$)/.test(userName)) note(user.line, 'Warning', `USER ${userName.replaceAll('\0', '?')} is the root user. The container runs as root.`);
  issues.sort((a, b) => a.line - b.line);
  const where = ({ line, severity, message }) => [line ? 'Line ' + line : 'File', severity, message];
  // What the image sets is unknown without a readable FROM.
  if (!stages.some(one => one.line)) return [...issues, ...known ? [{ severity: 'Error', message: 'No FROM instruction.' }] : []].map(where);
  if (!chain.at(-1).image) return issues.map(where);
  // Images such as distroless:nonroot and nginx-unprivileged already set a user that is not root.
  if (!user && !/nonroot|unprivileged/i.test(chain.at(-1)?.image || '')) issues.push({ severity: 'Warning', message: 'No USER instruction. The container runs as root.' });
  if (!chain.some(one => one.health)) issues.push({ severity: 'Info', message: 'No HEALTHCHECK instruction.' });
  return issues.map(where);
}
