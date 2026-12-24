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

// The commands of a shell script as lists of pipelines: [[first, second], [third]]. Quoted text stays whole.
function pipelines(script) {
  const out = [[]];
  let part = '', quote = '';
  const end = list => { if (part.trim()) out.at(-1).push(part.trim()); part = ''; if (list && out.at(-1).length) out.push([]); };
  const text = script.replace(/\\\n/g, ' ');
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '\\' && quote !== "'") { part += char + (text[++i] ?? ''); continue; }
    if (quote) { part += char; if (char === quote) quote = ''; continue; }
    if (char === '"' || char === "'") { quote = char; part += char; }
    else if (char === '#' && /(?:^|\s)$/.test(part)) { while (i + 1 < text.length && text[i + 1] !== '\n') i++; }
    else if (char === '\n' || char === ';') end(true);
    else if (char === '&' && text[i + 1] === '&') { end(true); i++; }
    else if (char === '|' && text[i + 1] === '|') { end(true); i++; }
    else if (char === '|') end(false);
    else if (char === '&' && !/[<>]$/.test(part) && text[i + 1] !== '>') end(true);
    else part += char;
  }
  end(true);
  // The script of sh -c "..." is run as well.
  for (const list of out.filter(list => list.length)) {
    for (const command of list) {
      const inner = /(?:^|\s|\/)(?:ba|da|a)?sh\s+(?:-\w+\s+)*-\w*c\s+(["'])([^]*)\1/.exec(command);
      if (inner) out.push(...pipelines(inner[2]));
    }
  }
  return out.filter(list => list.length);
}

const shellReads = /^(?:\(\s*)?(?:\w+=\S*\s+)*(?:sudo(?:\s+-\S+)*\s+)?(?:\w+=\S*\s+)*(?:\S*\/)?(?:ba|da|z|a)?sh(?=\s|$|\))/;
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
      if (lists.some(list => list.some((command, at) => at && shellReads.test(command) && list.slice(0, at).some(before => /(?:^|[\s($/])(?:curl|wget)\s/.test(before))))) note(line, 'Warning', 'Piping a remote script into a shell.');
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
