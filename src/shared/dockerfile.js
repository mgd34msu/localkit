// Reading a Dockerfile the way docker build does, and the checks of Dockerfile Linter. No page access.

/**
 * The instructions of a Dockerfile as { line, name, args, flags, heredocs }. Continued lines are
 * joined, comment lines are left out, and the text of a <<EOF block belongs to its instruction.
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
    const [, word, rest = ''] = /^\s*(\S+)(?:\s+([^]*?))?\s*$/.exec(joined) || [];
    if (!word) continue;
    let name = word.toUpperCase(), args = rest;
    const onbuild = name === 'ONBUILD';
    if (onbuild) { const inner = /^(\S+)\s*([^]*)$/.exec(args); name = inner?.[1].toUpperCase() || ''; args = inner?.[2] || ''; }
    const flags = [];
    for (let flag; (flag = /^--\S+(?:\s+|$)/.exec(args));) { flags.push(flag[0].trim()); args = args.slice(flag[0].length); }
    const heredocs = [];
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
        if (close === all.length) { unclosed.add(written); continue; }
        heredocs.push(all.slice(i + 1, close).join('\n'));
        i = close;
      }
    }
    out.push({ line, name, args, flags, heredocs, onbuild });
  }
  return out;
}

// The words of the exec form ["a","b"], or null.
function execForm(args) {
  if (!args.startsWith('[')) return null;
  try { const words = JSON.parse(args); return Array.isArray(words) && words.every(word => typeof word === 'string') ? words : null; } catch { return null; }
}

// A <<EOF or <<-'EOF' that opens a here-document: the dash and the word that closes it.
const opensText = /<<(-?)[ \t]*((?:"[^"\n]*"|'[^'\n]*'|\\.|[^\s"'\\;&|<>()`])+)/y;

// Words that open or close a group of commands, or stand before a command of one. Read only where a command starts.
const keyword = /\s*(\{|\}|!|time|then|do|done|else|elif|fi|for|select|while|until|if|case|esac|function\s+[\w.:-]+)(?=[\s;&|<>()]|$)/y;
const opens = { '{': '{', for: 'do', select: 'do', while: 'do', until: 'do', if: 'if', case: 'case' };
const closes = { '}': '{', done: 'do', fi: 'if', esac: 'case' };
const functionName = header => (/(?:^|[\s(])([\w.:-]+)\s*\(\s*\)$/.exec(header) || /^function\s+([\w.:-]+)$/.exec(header))?.[1];
// The program a command runs, without keywords, brackets and variables set before it.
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

// The words of a command without their quotes, and what $( ) and backticks run inside its double quotes.
function quotedWords(command) {
  const words = [], substituted = [];
  let word = null;
  for (let i = 0; i < command.length; i++) {
    let char = command[i];
    if (/\s/.test(char)) { word = null; continue; }
    if (!word) words.push(word = { text: '', quoted: false });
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
    } else word.text += char === '\\' ? command[++i] ?? '' : char;
  }
  return { words, substituted };
}

// The scripts that a command hands to a shell in quotes: sh -c, sh <<<, su -c, ssh, eval, and $( ) in double quotes.
function innerScripts(command) {
  if (!/["']/.test(command)) return [];
  const { words, substituted } = quotedWords(command);
  // echo and printf only write their words.
  if (/^(?:echo|printf)$/.test(programOf(command))) return substituted;
  const scripts = [...substituted];
  for (let at = 0; at < words.length; at++) {
    if (words[at].quoted) continue;
    const program = words[at].text.replace(/^.*[/(`]/, '').replace(/\.exe$/, '');
    if (program === 'eval') { scripts.push(words.slice(at + 1).map(word => word.text).join(' ')); break; }
    // ssh runs the words after the host in a shell on the other computer.
    if (program === 'ssh') { for (const word of words.slice(at + 1)) if (word.quoted) scripts.push(word.text.replace(/^--command=/, '')); break; }
    const shell = /^(?:ba|da|z|a)?sh$/.test(program);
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

// One script cut at ; && || and line breaks into pipelines, and those at | into commands. `inText` is set for the text of a here-document.
// A pipeline has `from`, the first command whose output holds a download, and `inner`, the pipelines of its quoted scripts.
function cut(script, inText, level) {
  const out = [[]];
  let part = '', quote = '';
  // Here-documents opened on the current line, the text of those read, and closing words that no later line has.
  const opened = [], texts = [], unclosed = new Set();
  // The groups { } ( ) loops and conditions that are open. A pipe after one takes the output of all its commands.
  const groups = [], functions = new Set();
  // How far keywords of the part are read, whether a group that closed in it downloads, and the command before it.
  let read = 0, held = false, last = '';
  const close = at => {
    for (const group of groups.splice(at)) {
      // Defining a function runs nothing. Calling it gives the output of its download.
      if (group.downloads) { if (group.name) functions.add(group.name); else held = true; }
    }
  };
  const open = group => { if (groups.length < 100) groups.push(group); };
  const keywords = () => {
    for (let found; keyword.lastIndex = read, found = keyword.exec(part);) {
      const word = found[1];
      read = keyword.lastIndex;
      if (opens[word]) open({ type: opens[word], name: word === '{' ? functionName(part.slice(0, found.index).trim() || last) : undefined });
      else if (closes[word]) { const at = groups.findLastIndex(group => group.type === closes[word]); if (at >= 0) close(at); }
    }
  };
  const bracket = char => {
    if (part.length > read) keywords();
    if (char === '(') open({ type: '(' });
    else {
      // The ) after a pattern of case closes nothing.
      const at = groups.findLastIndex(group => group.type === '(' || group.type === 'case');
      if (groups[at]?.type === '(') close(at);
    }
    part += char;
    read = part.length;
  };
  const finish = command => {
    keywords();
    const pipeline = out.at(-1);
    pipeline.push(command);
    // What echo or printf pipes into a shell, here or over ssh, is run as well.
    const feeds = pipeline.at(-2), typedIn = feeds && /^(?:echo|printf)$/.test(programOf(feeds)) && (shellReads.test(command) || /^(?:.*\/)?ssh$/.test(programOf(command)));
    const scripts = [...innerScripts(command), ...typedIn ? quotedWords(feeds).words.filter(word => word.quoted).map(word => word.text) : []];
    const inner = level < 8 ? scripts.flatMap(script => pipelines(script, level + 1)) : [];
    if (inner.length) (pipeline.inner ??= []).push(...inner);
    if (held || downloadWord.test(command) || functions.size && functions.has(programOf(command)) || inner.some(list => list.from !== undefined)) {
      pipeline.from ??= pipeline.length - 1;
      if (groups.length) groups.at(-1).downloads = true;
    }
    last = command;
  };
  const end = list => {
    const command = part.trim();
    if (command) finish(command);
    part = '';
    read = 0;
    held = false;
    if (!list) return;
    if (out.at(-1).length) out.push([]);
    if (!texts.length) return;
    const next = out.pop();
    for (const body of texts.splice(0)) for (const one of cut(body, true, level)) out.push(one);
    out.push(next);
  };
  const text = script.replace(/\\\n/g, ' ');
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
  const substituting = near => near.lastIndexOf('$(') > near.lastIndexOf(')');
  // $( ) and backticks in double quotes can hold quotes of their own, so each is taken as one piece. Not with a
  // here-document inside, whose text is read line by line. Returns where the piece ends, or -1.
  let matched = true;
  const piece = at => {
    const tick = text[at] === '`';
    if (!tick && !(matched && text[at] === '$' && text[at + 1] === '(')) return -1;
    const end = tick ? text.indexOf('`', at + 1) : substitutionEnd(text, at);
    // Without a closing bracket the search is not repeated for each later "$(".
    if (end < 0) { if (!tick) matched = false; return -1; }
    const inside = text.slice(at, end);
    return /(?<!<)<<(?!<)/.test(inside) || inText && inside.includes('\n') ? -1 : end;
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '<' && text[i + 1] === '<' && text[i + 2] !== '<' && text[i - 1] !== '<' && (!quote || quote === '"' && substituting(part.slice(-200)))) {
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
    else if (char === '#' && /(?:^|\s)$/.test(part)) { while (i + 1 < text.length && text[i + 1] !== '\n') i++; continue; }
    // A line break directly after | does not end the pipeline.
    else if (char === '\n' && !part.trim() && out.at(-1).length) part = '';
    else if (char === '\n' || char === ';') end(true);
    else if (char === '&' && text[i + 1] === '&') { end(true); i++; }
    else if (char === '|' && text[i + 1] === '|') { end(true); i++; }
    // |& pipes the error output along.
    else if (char === '|') { end(false); if (text[i + 1] === '&') i++; }
    else if (char === '&' && !/[<>]$/.test(part) && text[i + 1] !== '>') end(true);
    else if (char === '(' || char === ')') bracket(char);
    else part += char;
    if (after > i) i = after;
  }
  end(true);
  return out.filter(list => list.length);
}

// The commands of a shell script as lists of pipelines: [[first, second], [third]]. Quoted text stays whole.
// The text of a here-document follows the command that reads it, and so does a script given in quotes.
const pipelines = (script, level = 0) => cut(script, false, level).flatMap(list => [list, ...list.inner ?? []]);

const shellReads = /^(?:\(\s*)?(?:\w+=\S*\s+)*(?:sudo(?:\s+(?:-[CDghpRrTtUu]\s+[^\s-]\S*|-\S+))*\s+)?(?:\w+=\S*\s+)*(?:\S*\/)?(?:ba|da|z|a)?sh(?:\.exe)?(?=\s|$|\)|`)/;
const pipedToShell = lists => lists.some(list => list.some((command, at) => at > list.from && shellReads.test(command)));
/** Whether a shell script pipes what curl or wget downloads into a shell. */
export const pipesDownloadToShell = script => pipedToShell(pipelines(script));
const aptInstall = /(?:^|[\s(])(?:\S*\/)?apt(?:-get)?(?:\s+(?:-[oct]\s+\S+|-\S+))*\s+install(?=\s|$|\))/;
const apkAdd = /(?:^|[\s(])(?:\S*\/)?apk(?:\s+(?:(?:-X|--repository)\s+\S+|-\S+))*\s+add(?=\s|$|\))/;
const pipInstall = /(?<!\buv )(?:^|[\s(])(?:(?:\S*\/)?pip3?(?:\.\d+)?|python[\d.]*\s+-m\s+pip)(?:\s+-\S+)*\s+install(?=\s|$|\))/;
// The commands that empty a cache: rm and find, also after then, do or sudo, or the program's own command.
const removes = (path, own) => new RegExp(`^(?:(?:then|do|else|sudo|\\(|\\{)\\s*)*(?:rm|find)\\s[^]*(?:${path})|\\b(?:${own})\\b`);
// Where rm or find empties the cache: the folder itself, a folder above it, or a {a,b} list that names it.
const ends = `(?=$|[\\s"'])`;
const aptCleared = removes(`\\/var\\/lib\\/(?:apt\\/(?:lists|\\*)|apt\\/?\\*?${ends}|\\*${ends}|\\{(?:[^}\\s]*,)?apt[,}])`, 'apt(?:-get)?\\s+(?:dist-clean|distclean)');
const apkCleared = removes(`\\/var\\/cache(?:\\/?${ends}|\\/(?:apk(?=$|[\\s/*"'])|\\*${ends}|\\{(?:[^}\\s]*,)?apk[,}]))`, 'apk\\s+cache\\s+clean');
const pipCleared = removes('(?:\\/root|~|\\$HOME)\\/\\.cache', 'pip3?\\s+cache\\s+purge');
const mounted = (flags, folder) => flags.some(flag => /^--mount=(?=.*\btype=(?:cache|tmpfs)\b)/.test(flag) && folder.test(/(?:target|dst|destination)=([^,]+)/.exec(flag)?.[1].replace(/\/+$/, '') || ''));

// Package caches that stay in the layer a RUN instruction writes.
function cacheIssues(commands, flags, env) {
  const last = new Map();
  const later = (from, pattern) => (last.get(pattern) ?? last.set(pattern, commands.findLastIndex(command => pattern.test(command))).get(pattern)) > from;
  const issues = new Set();
  commands.forEach((command, at) => {
    if (aptInstall.test(command) && !mounted(flags, /^\/var\/lib\/apt(?:\/lists)?$/) && !later(at, aptCleared)) issues.add('apt-get install without cleaning /var/lib/apt/lists.');
    if (apkAdd.test(command) && !/--no-cache\b/.test(command) && !mounted(flags, /^(?:\/var\/cache\/apk|\/etc\/apk\/cache)$/) && !later(at, apkCleared)) issues.add('apk add without --no-cache.');
    if (pipInstall.test(command) && !/--no-cache-dir\b|\bPIP_NO_CACHE_DIR=["']?(?:1|true|yes|on)\b/i.test(command) && !/^(?:1|true|yes|on)$/i.test(env.PIP_NO_CACHE_DIR ?? '') && !mounted(flags, /^(?:\/root\/\.cache(?:\/pip)?|\/root)$/) && !later(at, pipCleared)) issues.add('pip install without --no-cache-dir.');
  });
  return [...issues];
}

// $VAR, ${VAR}, ${VAR:-word} and ${VAR:+word}. A variable without a known value becomes \0.
const expand = (text, values) => text.replace(/\$(?:\{(\w+)(?::?([-+])([^{}]*))?[^{}]*\}|(\w+))/g, (all, braced, mark, word, bare) => {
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

/** The findings of Dockerfile Linter as [where, severity, message]. */
export function lintDockerfile(source) {
  const issues = [], note = (line, severity, message) => issues.push({ line, severity, message });
  const globals = {}, stages = [];
  let stage = null;
  for (const item of readDockerfile(source)) {
    const { line, name, args, flags, heredocs, onbuild } = item;
    if (name === 'FROM') {
      const [written = '', as, alias] = args.split(/\s+/), image = expand(written, globals);
      const parent = stages.findLast(other => other.name && other.name === image.toLowerCase());
      stage = { line, image, parent, name: /^as$/i.test(as) ? alias?.toLowerCase() : '', runs: [], env: { ...parent?.env }, args: { ...parent?.args }, user: null, health: false, copies: false };
      stages.push(stage);
      if (!parent && image !== 'scratch' && !image.includes('@')) {
        const last = image.split('/').at(-1), colon = last.indexOf(':');
        if (colon < 0 ? image && !last.includes('\0') : /^(?:latest)?$/i.test(last.slice(colon + 1))) note(line, 'Warning', 'Base image is not pinned to a version.');
      }
      continue;
    }
    const values = stage ? { ...stage.args, ...stage.env } : globals;
    if (name === 'ARG' || name === 'ENV') {
      for (const [key, value] of pairs(args, values, name === 'ENV')) {
        if (!stage) globals[key] = value;
        else if (name === 'ENV') stage.env[key] = value;
        else stage.args[key] = value ?? globals[key];
      }
    } else if (name === 'RUN') {
      const words = execForm(args);
      // With RUN <<EOF the block is the script. In other commands it is the input of a program.
      const script = words ? words.join(' ') : /^\d*<<-?(?:"[^"]*"|'[^']*'|[^\s<"'])+$/.test(args) ? heredocs.join('\n') : [args, ...(/(?:^|\s|\/)(?:ba|da|a)?sh(?:\s+-\w+)*\s+<</.test(args) ? heredocs : [])].join('\n');
      const lists = pipelines(script);
      if (pipedToShell(lists)) note(line, 'Warning', 'Piping a remote script into a shell.');
      if (stage && !onbuild) stage.runs.push({ line, commands: lists.flat(), flags, env: { ...stage.env } });
    } else if (name === 'ADD') {
      const sources = (execForm(args) || args.split(/\s+/)).slice(0, -1);
      if (stage && !onbuild) stage.copies = true;
      if (!flags.some(flag => flag.startsWith('--checksum=')) && sources.some(from => /^https?:\/\//i.test(from) && !/\.git(?:#|$)/i.test(from))) note(line, 'Warning', 'ADD over HTTP cannot be verified. Download and checksum instead.');
    } else if (!stage || onbuild) continue;
    else if (name === 'COPY') stage.copies = true;
    else if (name === 'USER') stage.user = { line, text: expand(args, values) };
    else if (name === 'HEALTHCHECK') stage.health = true;
  }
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
  // Images such as distroless:nonroot and nginx-unprivileged already set a user that is not root.
  if (!user && !/nonroot|unprivileged/i.test(chain.at(-1)?.image || '')) issues.push({ severity: 'Warning', message: 'No USER instruction. The container runs as root.' });
  if (!chain.some(one => one.health)) issues.push({ severity: 'Info', message: 'No HEALTHCHECK instruction.' });
  return issues.map(({ line, severity, message }) => [line ? 'Line ' + line : 'File', severity, message]);
}
