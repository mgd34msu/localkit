// Finds private keys, tokens, passwords and logins in configuration files, source code, logs and notes. No page access.
//
//   findSecrets(text)            [{ type, start, end, severity, preview }] in order, without overlaps
//   findSecretsInBinary(bytes)   the same for the readable parts of a database, program or picture. start and end count in these parts
//
// A value in quotation marks behind a name such as "password" is a secret, unless it is empty, the name itself, a variable such as
// ${DB_PASSWORD}, or a placeholder. Without quotation marks, code and the words of a sentence are left out as well.

// ---- Private keys ----

const keyBegin = /-{4,5} ?BEGIN (?:[A-Z\d]+ ){0,4}PRIVATE KEY(?: BLOCK)? ?-{4,5}/g;
const keyEnd = /-{4,5} ?END (?:[A-Z\d]+ ){0,4}PRIVATE KEY(?: BLOCK)? ?-{4,5}/g;
// A block without its last line: how far the lines behind the first one still look like key data.
function endOfCutKey(text, from, limit) {
  let end = from, at = from, head = true;
  while (at < limit) {
    const next = text.indexOf('\n', at + 1), stop = next < 0 || next > limit ? limit : next;
    const line = text.slice(at, Math.min(stop, at + 2000)).trim();
    const data = /[A-Za-z\d+/]{32,}/.test(line), short = /^[^\s\w]{0,3}\s*[A-Za-z\d+/]+={0,2}["',]*$/.test(line);
    if (!data && line && !(head && /^(?:\\n|[\w-]+: )/.test(line)) && !(!head && short)) break;
    if (line) end = stop;
    if (data) head = false;
    else if (!head) break;
    at = stop;
  }
  return end;
}
function findKeys(text) {
  const found = [], begins = [...text.matchAll(keyBegin)], ends = begins.length ? [...text.matchAll(keyEnd)] : [];
  let next = 0;
  for (const [i, { 0: head, index }] of begins.entries()) {
    const from = index + head.length, limit = begins[i + 1]?.index ?? text.length;
    while (ends[next]?.index < from) next++;
    const end = ends[next];
    found.push({ start: index, end: end?.index < limit ? end.index + end[0].length : endOfCutKey(text, from, limit) });
  }
  // The key file of PuTTY, and a PEM file in Base64 as in a kubeconfig.
  for (const { 0: { length }, index } of text.matchAll(/^Private-Lines: \d+\r?\n(?:[A-Za-z\d+/=]+\r?\n?)+/gm)) found.push({ start: index, end: index + length });
  keyInBase64.lastIndex = 0;
  for (let match, from = 0; match = keyInBase64.exec(text); keyInBase64.lastIndex = from) {
    const { end, isKey } = wrappedKey(text, match.index, match[0], from);
    if (isKey) found.push({ start: match.index, end });
    from = end;
  }
  return found;
}
// Programs break such text into lines, also with a sign between them: \ in a command, \n in JSON, "…" + in a program, where the sign can
// also begin the next line and \n can stand in each text. Lines may begin like a comment or a quoted mail, and echo $KEY prints a space
// for each line end. + and / are letters of Base64 as well, so in front of a line they are signs only with a quotation mark or space.
const rowBreak = String.raw`(?:(?:(?:\\r)?\\n)?(?:["'][ \t]*(?:(?:[+,.\\]|&(?:[ \t]*_)?)[ \t]*)?|\\|[ \t]+)?\r?\n[ \t]*(?:[+.&][ \t]*(?=["'])|(?:(?:[#>;*]|--)[ \t]*)+|\/\/[ \t]+)?["']?|(?:\\r)?\\n| )`;
const nextRow = new RegExp(String.raw`(${rowBreak})([A-Za-z\d+/=]{40,}|[A-Za-z\d+/]+={0,2}|={1,2})(?=(["',\\]|[ \t]*\r?(?:\n|$))?)`, 'y');
// "-----BEGIN " in Base64 has three forms, by the number of characters in front of it. A line may end inside of it.
const keyInBase64 = new RegExp(`(?=${['LS0tLS1CRUdJT', 'LS0tQkVHSU4g', 'LS0tLUJFR0lO'].map(begin => [...begin].join(`${rowBreak}?`)).join('|')})[A-Za-z\\d+/=]+`, 'g');
const blockLine = /-----(?:(BEGIN) |END [A-Z\d. ]*-----)/g;
// The end may be missing. Only one character too many cannot be decoded.
const decodePart = part => atob(part.length % 4 === 1 ? part.slice(0, -1) : part);
// Follows a PEM text from line to line, as far as the END line of its last block: a certificate or the parameters of a curve often stand
// in front of the key, and a name or other text between them. Some programs write it in parts that each end with =. When the end is
// missing, the key goes on while the lines are long, or as long as the first one, and one shorter line may stand under them. Behind that
// one, only the END line itself still belongs to the key. No text in front of the position from belongs to it.
function wrappedKey(text, start, first, from) {
  let end = start + first.length, at = end, open = '', tail = '', rest, length = 0, isKey = false, isLast = false, under = null, lineStart = start;
  while (lineStart > from && /[A-Za-z\d+/]/.test(text[lineStart - 1])) lineStart--;
  if (lineStart < start && text[lineStart] === 'n' && text[lineStart - 1] === '\\') lineStart++;
  const width = end - lineStart;
  // rest is the text behind the last END line, and undefined inside of a block. Tells whether a block begins.
  const read = row => {
    const parts = (open + row).split(/=+/), last = parts.pop(), whole = last.length - last.length % 4;
    open = last.slice(whole);
    const seen = tail + parts.map(decodePart).join('') + atob(last.slice(0, whole)), all = seen + decodePart(open), lines = [...all.matchAll(blockLine)], line = lines.at(-1);
    if (line) rest = line[1] ? undefined : all.slice(line.index + line[0].length);
    tail = rest === undefined ? seen.slice(-200) : seen.slice(line.index);
    length += row.length;
    isKey ||= all.includes('PRIVATE KEY');
    return lines.some(([, begin]) => begin);
  };
  read(first);
  for (;;) {
    nextRow.lastIndex = at;
    const next = nextRow.exec(text);
    if (!next || next[2].startsWith('LS0tLS1CRUdJT') || isLast && !next[2].startsWith('LS0tLS1FTkQg')) break;
    const [, between, row, mark] = next, isLine = mark ?? (between === ' ' && text[nextRow.lastIndex] === ' ' ? ' ' : undefined), indent = /\n([ \t]*)/.exec(between)?.[1] ?? '', stop = nextRow.lastIndex;
    if (rest !== undefined) {
      // Behind the END line, the end of the line itself belongs to the key, and other text only when another block follows.
      const before = rest.length, wasKey = isKey, isWhole = row.length >= 40 || isLine !== undefined;
      if (read(row) && isWhole) { end = stop; under = indent; }
      else {
        isKey = wasKey;
        if (rest === undefined) break;
        if (!rest.trim() && (rest.length > before || row[0] === '=' && !/[\w=]/.test(text[stop] ?? ''))) end = stop;
        if (!isWhole || rest.length > 4000 || /[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(rest)) break;
      }
      at = stop;
      continue;
    }
    if (under === null) {
      const before = text.slice(text.lastIndexOf('\n', lineStart - 1) + 1, lineStart);
      under = /\S/.test(before) ? indent !== '' : indent === before;
    } else under = indent === under;
    const isLong = row.length >= 40 || row.length >= 16 && (row.length === width || row.endsWith('=') && row.length % 4 === 0);
    read(row);
    if (rest === undefined && row.length < 40 && (isLine === undefined || !isLong && !under && !row.endsWith('='))) break;
    end = at = stop;
    under = indent;
    isLast = !isLong && rest === undefined;
  }
  return { end, isKey: isKey && length > 53 };
}

// ---- Tokens that can be told by how they begin ----

const tokens = [
  ['AWS access key ID', 'A(?:KIA|SIA)[0-9A-Z]{16}', 'Critical'],
  ['GitHub token', 'gh[pousr]_[A-Za-z0-9_]{30,}|github_pat_[A-Za-z0-9_]{22,}', 'Critical'],
  ['GitLab token', 'gl(?:pat|dt|rt|cbt|ptt|ft|soat|agent|imt|oas)-[A-Za-z0-9_.-]{20,}', 'Critical'],
  ['Slack token', 'xox[abeoprs]-[A-Za-z0-9-]{10,}|xapp-[A-Za-z0-9-]{10,}', 'High'],
  ['Webhook address', 'https://(?:hooks\\.slack\\.com/(?:services|workflows)/|(?:\\w+\\.)?discord(?:app)?\\.com/api/webhooks/)[\\w/-]{20,}', 'High'],
  ['Stripe key', '(?:[sr]k_(?:live|test)|whsec)_[A-Za-z0-9]{16,}', 'Critical'],
  ['Google API key', 'AIza[A-Za-z0-9_-]{35}|GOCSPX-[A-Za-z0-9_-]{24,}|ya29\\.[A-Za-z0-9_-]{20,}', 'High'],
  // OpenAI and Anthropic, npm, PyPI, Docker, Hugging Face, SendGrid, DigitalOcean, Shopify, Telegram, Tailscale, HashiCorp, Linear,
  // Atlassian, Postman, New Relic, Databricks, Grafana, Mailgun, Twilio, age.
  ['API token', ['sk-(?=[\\w-]{0,200}\\d)[A-Za-z0-9_-]{20,}', 'npm_[A-Za-z0-9]{32,}', 'pypi-[A-Za-z0-9_-]{40,}', 'dckr_[po]at_[A-Za-z0-9_-]{20,}', 'hf_[A-Za-z0-9]{30,}', 'SG\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{30,}',
    'do[op]_v1_[a-f0-9]{40,}', 'shp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}', '\\d{8,10}:AA[A-Za-z0-9_-]{32,}', 'tskey-[A-Za-z0-9-]{20,}', 'hv[sb]\\.[A-Za-z0-9_-]{24,}', 'lin_(?:api|oauth)_[A-Za-z0-9]{32,}',
    'ATATT3[A-Za-z0-9_=-]{40,}', 'PMAK-[a-f0-9-]{50,}', 'NRAK-[A-Z0-9]{27}', 'dapi[a-f0-9]{32}', 'glsa_[A-Za-z0-9]{32}_[a-f0-9]{8}', 'key-[a-f0-9]{32}', 'SK[a-f0-9]{32}', 'AGE-SECRET-KEY-1[A-Z0-9]{58}'].join('|'), 'High'],
  // Only the beginning, see jwtReader()
  ['JWT', 'eyJ[A-Za-z0-9_-]{8}', 'High'],
];
// Rows of several million letters would exceed the memory of the search, so a token has a limit there and findSecrets() adds the rest.
const upTo = (pattern, limit) => pattern.replace(/\{(\d+),\}/g, (_, least) => `{${least},${Math.max(least, limit)}}`), TOKEN_LIMIT = 50000;
const anyToken = new RegExp(`(?<![A-Za-z0-9])(?:${tokens.map(([, pattern]) => `(${upTo(pattern, TOKEN_LIMIT)})`).join('|')})`, 'g');
// Tells where the row of letters, digits, _ and - ends that goes on at a position. Each row is read once, however often it is asked for.
function rowReader(text) {
  const other = /[^\w-]/g;
  let from = 0, to = -1;
  return at => {
    if (at < from || at > to) { other.lastIndex = from = at; to = other.exec(text)?.index ?? text.length; }
    return to;
  };
}
// Tells where the JWT ends that begins at a position, or gives 0 when there is none: three rows of any length with full stops between them.
function jwtReader(text, endOfRow = rowReader(text)) {
  return at => {
    const first = endOfRow(at), second = text[first] === '.' ? endOfRow(first + 1) : 0, end = text[second] === '.' ? endOfRow(second + 1) : 0;
    return first - at > 10 && second - first > 8 && end - second > 8 ? end : 0;
  };
}
// Keys with sk- in front have a long part of mixed characters or a UUID. sk-ssh-ed25519-cert-v01 is the name of an SSH algorithm for
// security keys, sk-circle12-extra-long-name a class on a page.
const isKey = value => !value.startsWith('sk-') || !/^sk-(?:ssh|ecdsa)-/.test(value) && (/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/i.test(value) || value.split('-').some(part => part.length > 15 && /\d/.test(part)));
const shorten = value => value.length >= 20 ? value.slice(0, 6) + '…' + value.slice(-4) : value.slice(0, 4) + '…';

// ---- Logins in addresses, headers and commands ----

// scheme://user:password@. With a name and a colon in front and a host behind the @, "42#Secret" is a password, not a port. Digits are
// a port only where an ordinary text would be taken for a login otherwise:
// - from 80 on in an address of the web: http://localhost:8080/@ada, http://localhost:8080?mail=ada@example.org
// - in other addresses in front of a path or a list of names: jdbc:sqlserver://db:1433;user=ada@db, kafka://b1:9092,b2:9092/x@y
// - in front of the quotation mark that ends the address, see isPort: {"cache":"redis://cache:6379","mail":"ada@example.org"}
// Behind an empty name, as in redis://:2024,abc@cache, there is no port. Quotation marks and angle brackets may belong to the password.
const NAME = '(?!\\[)[^\\s:/@"\'`<>]{0,200}:', PASSWORD = '((?:[^\\s@"\'`<>]|["\'`<>](?=[\\w@!$%^&*~#=?.-])){1,1000}(?:@[^\\s@/"\'`<>]{1,200}){0,5}@)';
const logins = [
  new RegExp(`(?<![A-Za-z0-9+.-])((?:https?|wss?):\\/\\/${NAME})(?!(?<!\\/:)(?:[89]\\d|[1-9]\\d{2,4})(?:[/?#]|["'\`<>)\\]}]*(?:[\\s,;:]|$)))${PASSWORD}`, 'gi'),
  new RegExp(`(?<![A-Za-z0-9+.-])((?!(?:https?|wss?):)[a-z][a-z0-9+.-]{1,20}:\\/\\/${NAME})(?!(?<!\\/:)\\d{1,5}(?:\\/|[?;,][\\w.-]+[=:]))${PASSWORD}`, 'gi'),
  // As in version 1.1.0
  /\b((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s:@/]+:)([^\s@/]+@)/gi,
];
function isPort(text, index, secret) {
  const mark = /^\d{1,5}(\\?["'`])[)\]}>]*[,;:]/.exec(secret)?.[1];
  if (!mark) return false;
  const before = text.slice(Math.max(0, index - 1000), index), line = before.slice(before.lastIndexOf('\n') + 1);
  // The mark is open in front of the address. Inside of a text, \" is one of its own.
  return (mark.length > 1 ? line : line.replace(/\\./g, '')).split(mark).length % 2 === 0;
}
// "--requirepass sets the password": the words of a sentence behind the name of an option.
const VERBS = '(?:(?:set|enable|disable|protect|require|take|expect|define|specifie|need|make|add|turn|change|configure|control|accept|allow|provide|give|read|store|contain|override|replace|secure|work|mean|let|ask|force|prevent|doe|ha)s|is|was|can|will|must|should|may|to|for|with|and|or|in|on|options?|flag|argument|parameter|setting|directive|command|value)';
const inSentence = `(?!${VERBS}(?:[.,;:!?]?[ \\t]+["'(]?[\\p{L}\\d]|[.,;:!?)]*[ \\t]*\\r?$))`;
const sentence = new RegExp(`^(?!${inSentence})`, 'iu');
// curl -u name:password, also as -sSu, in a list of texts such as ["curl","-u","name:password"], on the next line behind a \, inside of
// JSON, where a quotation mark is \", and with spaces when all of it or the password alone stands in quotation marks
const curlName = String.raw`(?!\))[^\s:"']{1,200}:`, inText = String.raw`(?:\\\\\\"|\\(?!")[^\n]|[^"\\\n])`;
const curlLogin = new RegExp(String.raw`(?=-)(?<=\s\\?["']?|,\\?["'])(?:-[#0-46aBfgGiIjJklLMnNOpqRsSvVZ]{0,10}[uU]|--user|--proxy-user)(?:\\?["'],?)?\s{0,40}(?:\\\r?\n\s{0,80})?\\?["']?${curlName}`
  + String.raw`(?<secret>(?<=(?<!\\)"${curlName})(?:\\.|[^"\\\n]){3,2000}(?=")|(?<=\\"${curlName})${inText}{3,2000}(?=\\")|(?<='${curlName})[^'\n]{3,}(?=')`
  + String.raw`|(?<!["']${curlName})(?:"(?:\\.|[^"\\\n]){1,2000}"|\\"${inText}{1,2000}\\"|'[^'\n]+')|(?<bare>(?=(?:[^\s"'\\]|\\[^\r\n]){3})[^\s"'\\]*(?:\\[^\r\n][^\s"'\\]*)*))`, 'gd');
// The parts of a command: a text in quotation marks, also over several lines when a space or sign stands in front of it, a \ with the
// character or line end behind it, a line end in a list of texts, and everything else as far as the command goes
const commandPart = /(?<plain>[^\n|;&"'\\]+)|\\"[^"\n]*\\"|"[^"\\\n]*(?:\\[^][^"\\\n]*){0,5000}"|'[^'\n]*'|(?<=[\s=$(])(?:"[^"\\]*(?:\\[^][^"\\]*){0,5000}"|'[^']*')|\\(?:\r\n|[^])|(?<=["'],[ \t\r]*)\n(?=\s*["'])/y;
// The first place in a sorted list with a value of at least this size
function placeOf(list, value) {
  let low = 0, high = list.length;
  while (low < high) { const middle = low + high >> 1; if (list[middle] < value) low = middle + 1; else high = middle; }
  return low;
}
// Finds the logins that belong to a curl command, as [match, position of the word curl]. A command goes on behind an address with & in
// quotation marks and on the lines behind a \, for 2,000 characters and texts in quotation marks. In a text that is cut off, a quotation
// mark can stand alone, so within a line the next 300 characters belong to it whatever stands in quotation marks.
function findCurlLogins(text) {
  const logins = [...text.matchAll(curlLogin)], starts = logins.map(login => login.index), owners = new Map(), read = new Set();
  const curls = logins.length ? Array.from(text.matchAll(/\bcurl\b/g), match => match.index) : [];
  for (const start of curls) {
    if (start > starts.at(-1)) break;
    const near = /^[^\n|;&]{0,301}/.exec(text.slice(start + 4, start + 305))[0].length;
    for (let i = placeOf(starts, start); starts[i] <= start + near + 6; i++) owners.set(i, start);
    // Another curl in the same command, whose parts are known
    if (read.has(start)) continue;
    const isList = /["']/.test(text[start + 4] ?? '') && /^\s*,/.test(text.slice(start + 5, start + 10));
    commandPart.lastIndex = start + 4 + isList;
    for (let last = start, spent = 0, at = commandPart.lastIndex, part; part = commandPart.exec(text); at = commandPart.lastIndex) {
      const end = commandPart.lastIndex, { plain } = part.groups, canHold = plain || isList || part[0].startsWith('\\"');
      let next = placeOf(curls, at);
      if (canHold) for (let i = placeOf(starts, at); starts[i] < end + 3; i++) {
        while (curls[next] < starts[i] && curls[next] < end) { last = curls[next++]; spent = at - last; }
        if (spent + starts[i] - at <= 2000 && !(owners.get(i) > last)) owners.set(i, last);
      }
      if (canHold) for (; curls[next] < end; next++) { last = curls[next]; spent = at - last; }
      if (canHold) for (let i = placeOf(curls, at); curls[i] < end; i++) read.add(curls[i]);
      spent += plain ? end - at : 1;
    }
  }
  return [...owners].filter(([i]) => endBare(text, logins[i]) && !isDockerUser(text, logins[i])).map(([i, start]) => [logins[i], start]);
}
// In a password without quotation marks \" is a character of it. But when a text that began with \" is still open, as in
// {"ping":"sh -c \"curl -u name:password\""}, it ends that text and the password. Tells whether three characters are left.
function endBare(text, login) {
  const { bare } = login.groups, range = login.indices.groups.secret, marks = [...bare?.matchAll(/(?<!\\)\\+["']/g) ?? []];
  if (!marks.length) return true;
  const before = text.slice(Math.max(0, range[0] - 2000), range[0]), line = before.slice(before.lastIndexOf('\n') + 1).match(/(?<!\\)\\+["']/g) ?? [];
  const closing = marks.find(([mark]) => line.filter(other => other === mark).length % 2);
  if (!closing) return true;
  login.groups.secret = bare.slice(0, closing.index);
  range[1] = range[0] + login.groups.secret.length;
  return login.groups.secret.length > 2;
}
// docker run --name curl-test -u 1000:1000 nginx: up to the name of the image or container the options belong to docker, where -u names a
// user and a group. Options with a value, and options without one, also of podman and nerdctl:
const dockerValues = /^--(?:add-host|annotation|arch|attach|authfile|blkio-weight(?:-device)?|cap-add|cap-drop|cert-dir|cgroup-(?:conf|parent)|cgroupns|cgroups|chrootdirs|cidfile|conmon-pidfile|cpu-(?:count|percent|period|quota|rt-period|rt-runtime|shares)|cpus|cpuset-(?:cpus|mems)|creds|decryption-key|detach-keys|device(?:-cgroup-rule|-(?:read|write)-(?:bps|iops))?|dns(?:-opt(?:ion)?|-search)?|domainname|entrypoint|env(?:-file|-from-file|-merge)?|expose|gidmap|gpus|group-(?:add|entry)|health-[a-z-]+|hostname|hosts-file|hostuser|image-volume|index|init-(?:ctr|path)|io-max(?:bandwidth|iops)|ip6?|ipc|isolation|kernel-memory|label(?:-file)?|link(?:-local-ip)?|log-(?:driver|opt)|mac-address|memory(?:-reservation|-swap|-swappiness)?|mount|name|net(?:work)?(?:-alias)?|oom-score-adj|os|passwd-entry|personality|pid(?:file|s-limit)?|platform|pod(?:-id-file)?|preserve-fds?|publish|pull|rdt-class|requires|restart|retry(?:-delay)?|runtime|sdnotify|seccomp-policy|secret|security-opt|shm-size(?:-systemd)?|stop-(?:signal|timeout)|storage-opt|sub[gu]idname|sysctl|systemd|timeout|tmpfs|tz|uidmap|ulimit|umask|unsetenv|user|userns|uts|variant|volume(?:-driver|s-from)?|workdir)$/;
const dockerFlags = /^--(?:build|detach|disable-content-trust|env-host|help|http-proxy|init|interactive|latest|no-(?:deps|healthcheck|hostname|hosts|tty|TTY)|oom-kill-disable|passwd|privileged|publish-all|quiet(?:-build|-pull)?|read-only(?:-tmpfs)?|remove-orphans|replace|rm|rmi|rootfs|service-ports|sig-proxy|tls-verify|tty|unsetenv-all|use-aliases|use-api-socket|[^=\r\n\u2028\u2029]*=.*)$/;
function isDockerUser(text, login) {
  const before = text.slice(Math.max(0, login.index - 2000), login.index), from = [...before.matchAll(/\b(?:docker|podman|nerdctl)(?:-compose)?(?=[\s"'\\])/g)].at(-1)?.index;
  if (from === undefined) return false;
  const command = before.slice(from).replace(/\\\r?\n|\\?["'],\s*\\?["']/g, ' ');
  // A quotation mark that is still open: the login stands in the value of an option, such as --health-cmd "curl -u name:password"
  if (/["']/.test(command.replace(/\\"[^"]*\\"|"(?:\\[^]|[^"\\])*"|'[^']*'/g, '').replace(/\s["']$/, ''))) return false;
  const words = command.match(/(?:\\"[^"]*\\"|"(?:\\[^]|[^"\\])*"|'[^']*'|\\.|[^\s"'\\,]|,(?=\S))+|\n/g) ?? [];
  if (words.some(word => /[\n|;&]/.test(word.replace(/"[^"]*"|'[^']*'|\\./g, '')))) return false; // Another command
  const run = words.findIndex(word => /^["']?(?:run|exec|create)["']?$/.test(word));
  if (run < 0) return false;
  // Behind an option that is not listed the next word can be its value or the image. Then only two numbers are taken for a user and a group.
  const isNumbers = /^(?:-[^-\s"',]*?[uU]|--[a-z-]+)[\s\\"',]*\d+:[\\"']*\d+$/.test(login[0]);
  let isKnown = true;
  for (let i = run + 1; i < words.length; i++) {
    const word = words[i].replace(/^["']|["']$/g, ''), next = words[i + 1]?.replace(/^["']|["']$/g, '') ?? '';
    if (!word.startsWith('-')) return (isKnown || isNumbers) && !words.slice(i).some(other => /\bcurl\b/.test(other)) && !words.some(other => /^["']?--entrypoint(?:=|["']?$)/.test(other));
    // In a group such as -itv the first letter with a value has the rest of the word as its value, or the next word.
    const short = /^-([^-].*)$/.exec(word)?.[1].match(words[run].includes('exec') ? /^[dilqtTP]*(.?)(.*)/ : /^[diqtTP]*(.?)(.*)/);
    if (short ? !short[1] || short[2] : dockerFlags.test(word)) continue;
    if (short ? !/[acehlmpuvw]/.test(short[1]) : !dockerValues.test(word)) {
      if (next.startsWith('-')) continue;
      if (/(?:^|\/)curl(?:[:@][^/]*)?$/.test(next)) return false;
      isKnown = false;
    }
    i++;
  }
  return isKnown || isNumbers;
}
const others = [
  ['Authorization header', /\bauthorization["']?\s{0,5}[:=]\s{0,5}["']?(?:bearer|basic|token|digest|apikey)\s{1,5}(?<secret>[^\s"'`,;<>]{8,})/gid, 'High', value => !/^(?:my|your|the|some|access)?[-_]?(?:access[-_]?)?(?:token|jwt|key)$/i.test(value) && !/^your/i.test(value)],
  ['Password assignment', /\bmysql(?:dump|admin|import)?\b[^\n|;&]{0,200}?[ "',]-p(?<secret>[^\s'",]{3,}|'[^'\n]+'|"[^"\n]+")/gd, 'Medium'],
  ['Password assignment', /\bsshpass\s{1,5}-p\s{0,5}(?<secret>'[^'\n]+'|"[^"\n]+"|[^\s'"]+)/gd, 'Medium'],
  ['Password assignment', /\b(?:docker|podman)\s{1,5}login\b[^\n|;&]{0,200}? -p\s{0,5}(?<secret>[^\s'"]{3,}|'[^'\n]+'|"[^"\n]+")/gd, 'Medium'],
  // Configuration files of Redis and LDAP: the value stands behind a space. "requirepass is not compatible with" is a sentence.
  ['Password assignment', /^[ \t]*(?:#[ \t]*)?(?:requirepass|masterauth|sentinel[ \t]+auth-pass[ \t]+\S+|bindpw|rootpw)[ \t]+(?<secret>"[^"\n]+"|'[^'\n]+'|[^\s"']+)(?=[ \t]*\r?$)/gimd, 'Medium'],
  ['Password assignment', new RegExp(`(?:--|\\bconfig["']?,?[ \\t]+["']?set["']?,?[ \\t]+["']?)(?:requirepass|masterauth)["']?(?:,[ \\t]*|[ \\t]+)${inSentence}(?<secret>"[^"\\n]+"|'[^'\\n]+'|[^\\s"',]+)`, 'gimdu'), 'Medium'],
  ['Password assignment', /\blogin\s{1,20}\S{1,200}\s{1,20}password\s{1,20}(?<secret>\S+)/gd, 'Medium'],
  ['Password assignment', /\b(?:identified(?:\s{1,5}with\s{1,5}\w{1,60})?\s{1,5}(?:by|as)|password)\s{1,5}(?:password\s{1,5})?(?<secret>'[^'\n]{3,}'|"[^"\n]{3,}")/gid, 'Medium'],
  ['Password assignment', /\b(?:password|passphrase|passcode|passwort|kennwort)\s{1,3}(?:is|was|ist|lautet)\s{0,3}:?\s{1,3}["'“„‘]?(?<secret>[^\s"'”“’]{4,})/gid, 'Medium', value => looksMadeUp(value)],
];

// ---- A name such as DB_PASSWORD with a value behind it ----

const secretWord = /(?:password|passwd|passwort|passphrase|passcode|kennwort|contraseña|contrasena|senha|wachtwoord|motdepasse|pwd|secret|apikey|secretkey|accesskey|privatekey|(?:auth|access|refresh|bearer|api|bot|id|session)token)$/;
const wholeWord = /^(?:pass|pw|psk|token|credentials?|(?:db|smtp|user|root|mail|admin|ftp|ssh|redis|sql|pg|mysql|require)pass|masterauth|bindpw|rootpw)$/;
const keyOwner = /^(?:api|access|secret|private|encryption|encrypt|master|signing|sign|auth|shared|preshared|account|app|service|storage|session|deploy|license|licence|crypto|aes|hmac|jwt|cipher)$/;
// "password2" and "DB_PASSWORD_PROD" are passwords, "password_file" and "token_count" are not.
const neutralEnd = /^(?:\d+|old|new|prod|production|dev|development|test|testing|staging|stage|live|local|default|value|plain|plaintext|string|str|raw|base|base64|b64|enc|encrypted|hash|hashed)$/;
const notOwn = /^(?:err|errors?|msg|message|label|hint|next|prev|previous|page|continuation|cancel|cancellation|sync|syntax|unexpected|bos|eos|pad|unk|mask|sep|cls|special|start|end|max|min|first|last|stop|num|total|per|forgot|reset|change|update|show|hide|toggle|validate|verify|check|is|has|needs?|requires?)$/;
const wordsOf = name => name.replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1_$2').replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1_$2').toLowerCase().split(/[_.\-$:]+/).filter(Boolean);
// Gives 'key' for a name such as "key" or "row_key": only a value that looks like a key is a secret there.
function isSecretName(name, before = '') {
  if (name === '_auth') return true; // .npmrc
  const words = wordsOf(name);
  while (words.length > 1 && neutralEnd.test(words.at(-1))) words.pop();
  const last = words.at(-1) ?? '', owner = words.at(-2) ?? before.match(/(?<!\p{L})(\p{L}+)[ \t]$/u)?.[1].toLowerCase() ?? '';
  if (words.some(word => notOwn.test(word)) && !/^pass/.test(words[0])) return false;
  if (last === 'key') return keyOwner.test(owner) || 'key';
  return secretWord.test(last.replace(/(?<!\d)\d+$/, '')) || wholeWord.test(last);
}

const STATES = new Set(('null none nil undefined true false yes no on off string str text number num int integer bool boolean any object unknown never void required optional hidden redacted removed masked changed unchanged '
  + 'empty blank unset set missing invalid incorrect wrong expired ok accepted rejected denied fail failed failure valid enabled disabled prompt ask n/a todo tbd protected encrypted passwords rotated revoked generated function').split(' '));
const NOTHING = /^(?:null|none|nil|undefined|true|false|yes|no|on|off)$/i;
const PROSE = new Set(('a an the this that these those is are was were be must should may might can cannot will would has have had not no do does did to for from with without of in on at by as and or if when where which who '
  + 'your you we they it its my our enter use used using see please choose type same at least minimum between option options flag argument parameter switch field instead before after must-have needs need contains containing end identifier').split(' '));
const isMask = value => /^(?:([*•●xX#._\-?…])\1*…?|(?:[xX]{2,}|[*•●]+)(?:[-_ ](?:[xX]{2,}|[*•●]+))*|<%[^<>]*%>|<[\p{L} _.-]*>|\[(?:(?:redacted|filtered|hidden|masked|removed)(?![\p{L}\d])[^\]]*|(?:your[-_ ])?(?:db[-_ ])?(?:password|secret|token|key))\])$/iu.test(value);
// ${NAME}, {{ name }}, {name}, $NAME, %NAME%, %(name)s, #{name}, @NAME@, __NAME__, process.env.NAME. "$ECRET99" and "{s3cret9}" are none.
const isVariable = value => /^(?:\$\{\{?[^{}]*\}?\}|\$\([^()]*\)|\{\{[^{}]*\}\}|\{\p{L}*\}|%\{[\w.]+\}|%[sdv]|%[A-Z_]+%|%\([\w.]+\)s|\$[A-Z_]+|\$[A-Z\d]*_[A-Z\d_]*|#\{[^{}]*\}|@[A-Z_]+@|__[A-Z_]+__|(?:process\.env|import\.meta\.env)\.\w+)$/u.test(value) && !/:-[^}]/.test(value);
const looksMadeUp = value => value.length > 3 && (/\d/.test(value.replace(/[.,]$/, '')) && /\D/.test(value) || /^\d{4,}[.,]?$/.test(value) || /[^\p{L}\d\s][\p{L}\d]/u.test(value.slice(1).replace(/['’./-]/g, '')) || /\p{Ll}\p{Lu}/u.test(value));

// changeme, example, your_api_key, YOUR_OPENAI_KEY
const isPlaceholder = value => /^(?:(?:change|replace)[-_ ]?(?:me|this)|(?:example|placeholder)(?:[-_ ]?(?:password|secret|token|key))?|your(?:[-_ ]?(?:own|new|secret|strong|secure|api|auth|access|bot|client|app|db|database|jwt|user|admin|root|github|openai|google|aws|stripe|slack))*[-_ ]?(?:password|passwd|passphrase|pwd|secret|token|key)(?:[-_ ]?here)?)$/i.test(value)
  || /^YOUR(?:_[A-Z]+)+$/.test(value);
const plainWord = word => word.toLowerCase().replace(/[^\p{L}\d]/gu, '');
const isCode = value => /^(?:(?:await|new|yield|typeof)\s|(?:[A-Za-z_$][\w$]*(?:\??\.|::|->))*[A-Za-z_$][\w$]*!?\s?(?:\(.*\)|\[["'\w].*\])|[A-Za-z_$][\w$]*(?:\??\.[\w$]+)+\()/.test(value)
  || /^(?:process|os|self|this|req|request|res|response|config|cfg|env|settings|options|opts|params|args|props|state|data|user|form|ctx|context|secrets?|vars?|github|event|body|input|values|local|module|each|app|creds|credentials|session|auth|e|event|cls|super)(?:\??\.|->)[A-Za-z_$]/.test(value);

// The name of a type in a program, such as Uint8Array or KeyObject.
const isType = value => /^[A-Z][A-Za-z\d_.]*(?:\[\]?)*(?:<.*)?$/.test(value) && !/\d$/.test(value);

// name, an optional closing quote, and the sign in front of the value
const named = /(?<![\p{L}\p{N}_.$-])([\p{L}\p{N}_.$-]{2,100})(\\?["'`]?(?:\[\w{0,10}\]|\])?\??)\s*(=>|:=|\|\|=?|\?\?=?|[=!]==?|=|:)(?![=:]|\/\/)[ \t]*/gu;
const pairs = [
  // Every name with one of these words at its end, whatever stands in front of it
  /\b(?<name>password|passwd|pwd|secret|api[_-]?key|token)\b\s*[:=](?=\s*["'])/gi,
  /\b(?:name|key)\\?["']?\s{0,5}[:=]\s{0,5}\\?["']?(?<name>[\w.-]{2,100})\\?["']?\s{0,5},?\s{0,40}\\?["']?value\\?["']?\s{0,5}[:=][ \t]{0,20}/gi,
  /\b(?:define|getenv|env|setenv|get|set|put|fetch|setProperty|getProperty|getOrDefault)\s?\(\s?["'](?<name>[\w.-]{2,100})["']\s?,\s?(?=["'])/gi,
  /#define[ \t]+(?<name>\w{2,100})[ \t]+(?=["'])/g,
  /<(?<name>[\w:.-]{2,100})(?:\s[^<>]{0,200})?>(?=[^<>\n]{3,500}<\/)/g,
  /(?<=\s)--?(?<name>[a-zA-Z][\w-]{1,60})[ \t]{1,5}(?=[^\s-])/g,
];
// The list of options in the help text of a program: "  -p, --password  Password for the user". Two spaces stand in front of the
// description, or it begins with a capital letter and goes on like a sentence.
const optionStart = /^[ \t]*(?:--?[\w-]+(?:, ?|[ \t]*\|[ \t]*|\/))*$/;
function isDescription(rest, name, gap, before) {
  const [first, second = ''] = rest.split(/[ \t]+/), word = first.replace(/[.,;:]$/, '');
  if (!optionStart.test(before) || !/^\p{L}+(?:['’-]\p{L}+)*$/u.test(word) || /\p{Ll}\p{Lu}/u.test(word)) return false;
  if (!second) return gap > 1 && word.toLowerCase() === name.toLowerCase();
  return /^["'(<\[]?\p{L}/u.test(second) && (gap > 1 || /^\p{Lu}\p{Ll}/u.test(word) && PROSE.has(second.toLowerCase()));
}
const lineStart = /^[\s>+\-*#;|"'{,]*(?:(?:export|set|setx|env|ENV|ARG|SET|declare -x|-e|--env)\s+)*["'$]?$/;
const codeLine = /^\s*(?:(?:export\s+)?(?:const|let|var|type|final|private|public|protected|static|readonly|return|case|if|elif|while|auto|def|func|fn|function|my|our)\b|(?:this|self)[.-])/;

// token=4096
const isCount = (name, value) => /(?:token|key|auth)$/i.test(name) && /^(?:[\d.,]{1,8}|[\^~]?\d+\.\d+\.\d+)$/.test(value);
const isWorkingFolder = (name, value) => /^(?:old)?pwd$/i.test(name) && /^(?:[/~]|[A-Z]:\\)/.test(value);
// 9f8e7d6c5b4a or wJalrXUtnFEMI7MDENG9b: letters and digits in turn
const isKeyLike = value => /^[\w+/=-]{12,}$/.test(value) && (/^(?=.*\d)(?=.*[a-f])[\da-f]{16,}$/i.test(value) || (value.match(/\d(?=[A-Za-z])|[A-Za-z](?=\d)/g) ?? []).length > 2);

// Text in quotation marks. It may begin on the next line, and program formatters break a long one into parts, with a plus sign
// between them or one below the other.
const opening = /\s*(?:\(\s*)?(?:[a-zA-Z]{1,2}|@|\$)?(\\?)(["'`“”„‘’‚«])/y;
const further = /(?:\s*(?:\+(?:\s*[\w$.]+\s*\+)?|&|\.\.?|\\(?=\r?\n))\s*|[^\S\n]*\r?\n[^\S\n]*)(?:[a-zA-Z]{1,2}|@|\$)?(\\?)(["'`])/y;
// Finds the ends of lines and comments and the quotation marks, each one once, however many names stand on the line.
class Lines {
  constructor(text) { Object.assign(this, { text, from: 0, end: -1, note: -1, noteEnd: -1, markFrom: 0, mark: -1 }); }
  // Where the line ends that `at` is on
  endOf(at) {
    if (at < this.from || at > this.end) {
      const end = this.text.indexOf('\n', at);
      Object.assign(this, { from: at, end: end < 0 ? this.text.length : end });
    }
    return this.end;
  }
  // Where the next quotation mark stands, or the end of the text
  markAfter(at) {
    if (at < this.markFrom || at > this.mark) {
      anyMark.lastIndex = at;
      Object.assign(this, { markFrom: at, mark: anyMark.exec(this.text)?.index ?? this.text.length });
    }
    return this.mark;
  }
  // Leads from a comment behind a sign or a value to the end of its line. What stands on the next line belongs to the name in front of the
  // comment, not to one inside of it.
  skipComment(at) {
    comment.lastIndex = at;
    if (!comment.test(this.text) || at > this.note && at < this.noteEnd) return at;
    if (at !== this.note) Object.assign(this, { note: at, noteEnd: this.endOf(at) });
    return this.noteEnd;
  }
}
const comment = /[^\S\n]*(?:#|\/\/)/y, anyMark = /["'`]/g;
const closing = { '“': '”', '”': '”', '„': '“', '‘': '’', '’': '’', '‚': '‘', '«': '»' };
const LONGEST = 10000;
// Where the text ends that begins at from. One that goes on over several lines has to end like a value.
function endOfQuote(text, from, mark, lines) {
  let last = -1;
  const near = /[”“’‘»]/.test(mark) ? text.slice(from, from + 301) : null;
  for (let at = from; ;) {
    const end = near ? near.indexOf(mark, at - from) + from : text.indexOf(mark, at);
    if (end < from) break;
    let slashes = 0;
    while (mark[0] !== '\\' && end - slashes > from && text[end - 1 - slashes] === '\\') slashes++;
    // \" and, in YAML, SQL and tables, "" stand for a quotation mark inside the text.
    const isDoubled = mark.length === 1 && end > from && text[end + 1] === mark && /[\p{L}\p{N}]/u.test(text[end + 2] ?? '');
    if (slashes % 2 || isDoubled) {
      if (!isDoubled) last = end;
      at = end + 1 + isDoubled;
      if (end - from > LONGEST) break;
      continue;
    }
    const line = text.slice(from, end).indexOf('\n');
    if (line < 0) return end;
    if (last >= 0 && last < from + line) return last; // "C:\"
    if (end - from <= LONGEST && /^\s*(?:$|[,;)}\]#]|\/\/)/.test(text.slice(end + mark.length, end + mark.length + 40).split('\n', 1)[0])) return end;
    break;
  }
  const stop = lines.endOf(from);
  return last >= 0 && last < stop ? last : text[stop - 1] === '\r' ? stop - 1 : stop;
}
// The code between two texts in a program: 'password: ' + value + '.', fmt("password: ", value, "x"). It begins and ends with a sign, and
// only names, numbers and signs stand in it. The password in "it's password: '+Summer24'" does not end like that.
const isCodeBetween = value => /^\s*[)\]}+,;:?&|.]/.test(value) && /[+,;:?&|.=([{\s]$/.test(value) && /^[\w$\-+,;:?&|=.(){}[\]\s]*$/.test(value) && (/[\w$]/.test(value) ? !/[)\]{}][\w$]|[\w$][{}]/.test(value) : /^[\s)]*\s\S{1,2}\s+$/.test(value))
  || /^\s*[)\]};,]+\s+(?:\/\/|#)\s/.test(value);
// Gives null when the quotation mark begins no value, and undefined when there is none.
function quotedAt(text, at, lines) {
  opening.lastIndex = lines.skipComment(at);
  const first = opening.exec(text);
  if (!first) return undefined;
  const crossed = first[0].includes('\n'), quote = first[2];
  let start = opening.lastIndex, mark = first[1] + (closing[quote] ?? quote);
  // Three quotation marks around a text, or two in a table
  if (!first[1] && text[start] === quote) {
    const size = text[start + 1] === quote ? 3 : /[\p{L}\p{N}]/u.test(text[start + 1] ?? '') ? 2 : 0;
    if (!size) return null;
    start += size - 1;
    mark = quote.repeat(size);
  }
  let end = endOfQuote(text, start, mark, lines), value = text.slice(start, end), next = end + mark.length;
  // A name in quotation marks on the next line is no value.
  if (crossed && /^\s*[:=]/.test(text.slice(next, next + 20))) return null;
  if (!crossed) {
    // 'password: ' + value: this quotation mark ends a text.
    const line = text.slice(Math.max(0, at - 300), start - mark.length), before = line.slice(line.lastIndexOf('\n') + 1);
    const stop = Math.min(lines.endOf(start), start + LONGEST), next = lines.markAfter(start);
    if (before.split(quote).length % 2 === 0 && (next >= stop ? /^\s*(?:$|[,;)+:?\]}|&]|\.\w)/.test(text.slice(start, stop)) : isCodeBetween(text.slice(start, next)))) return null;
  }
  for (;;) {
    further.lastIndex = lines.skipComment(next);
    const part = further.exec(text);
    if (!part) break;
    const from = further.lastIndex, to = endOfQuote(text, from, part[1] + part[2], lines);
    next = to + part[1].length + 1;
    if (/^\s*[:=]/.test(text.slice(next, next + 20)) || text.slice(from, to).includes('\n')) break;
    value += text.slice(from, to);
    end = to;
  }
  return { start, end, value, quote };
}
// Whether a value in quotation marks is no secret.
function isOpen({ value, quote }, name, before) {
  if (!value.trim() || value.length < 4 && !/[\p{L}\d]/u.test(value)) return true;
  if (isMask(value) || isVariable(value) || isPlaceholder(value) || value.length < 1000 && plainWord(value) === plainWord(name.split('.').at(-1))) return true;
  // `Bearer ${token}`
  if (quote === '`' && value.includes('${') && !looksMadeUp(value.replace(/\$\{[^{}]*\}/g, '').trim())) return true;
  // "@tokenizer/token": "^0.3.0", and the option of fetch()
  return /@[\w.-]+\/$/.test(before) || /(?:^|\.)credentials$/i.test(name) && /^(?:same-origin|include|omit)$/.test(value);
}

// The part of the text behind the sign that is the value, as [start, end], or null when it is no secret.
function valueAt(text, at, name, { sign, before, kind, line: optionLine = '', gap = 0, crossed = false, lines }) {
  let rest = text.slice(at, at + 4000).split('\n', 1)[0];
  const lineEnd = at + rest.length;
  rest = rest.replace(/\r$/, '');
  // password: string = 'x', password: Optional[str] = "x"
  const typed = rest.match(/^(?:&(?:'static )?str|[A-Za-z]+(?:<[\w, ]+>|\[[\w, ]+\])?(?: ?\| ?[A-Za-z]+)*)\s*=(?=\s*(?:["'`]|[a-z]?["']|$))/)?.[0].length || 0;
  at += typed;
  rest = rest.slice(typed);
  const isAny = isSecretName(name, before) === 'key', quoted = quotedAt(text, at, lines), compared = /==|!=/.test(sign);
  if (quoted) {
    if (isOpen(quoted, name, before) || isAny && !isKeyLike(quoted.value)) return null;
    // if (typeof password === 'string'), if (token === 'end')
    if (compared && !looksMadeUp(quoted.value) && (/\btypeof\s+[\w$.]*$/.test(before) || /token$/i.test(name) || STATES.has(quoted.value.toLowerCase()))) return null;
    return [quoted.start, quoted.end];
  }
  if (quoted === null || isAny || compared || crossed || /=>|\|\||\?\?/.test(sign)) return null;
  const spaces = rest.match(/^[ \t]*/)[0].length;
  at += spaces;
  rest = rest.slice(spaces);
  // password: |  with the value on the next, indented lines
  if (/^[|>][-+]?\d?\s*$/.test(rest) && sign === ':') {
    const block = text.slice(lineEnd, lineEnd + 4000).match(/^\n([ \t]+)([^\n]*(?:\n\1[^\n]*)*)/);
    return block && block[2].trim().length > 3 && !/BEGIN|^\$/.test(block[2]) ? [lineEnd + 1 + block[1].length, lineEnd + block[0].length] : null;
  }
  const fallback = rest.match(/^\$\{[\w.]+:-([^{}]{4,})\}/);
  if (fallback) return isVariable(fallback[1]) ? null : [at + fallback[0].length - 1 - fallback[1].length, at + fallback[0].length - 1];
  rest = rest.replace(/^&[\w-]+\s+(?=\S)/, anchor => { at += anchor.length; return ''; }); // password: &name value
  if (kind !== 'element' && (/^(?:[[({|>&!]|\$[({])/.test(rest) && !/^[&!|>](?=[^\s&]*\w{3})\S*$/.test(rest) || /^!\p{L}+(?:\s|$)/u.test(rest))) return null;
  const starts = lineStart.test(before), env = starts && sign === '=' && !/;\s*$/.test(rest) && !(/\p{Ll}\p{Lu}/u.test(name) && /[ \t]$/.test(text.slice(at - 1, at)));
  let value = rest;
  if (kind === 'element') value = rest.slice(0, rest.indexOf('</'));
  else if (starts && kind !== 'option') {
    value = value.replace(/(?<!\s)\s+[#;](?<!\s[#;].*?(?=.)\s[#;]).*$/, '');
    // password=a user=b and password=a&user=b
    const next = value.search(/(?:(?<!\s)\s+|&)[\w.-]+=/);
    if (next > 0 && sign === '=') value = value.slice(0, next);
    if (!env) value = value.replace(/[,;]\s*$/, '');
    else if (/;(?<!;\S*?;)\S*=/.test(value)) value = value.split(';', 1)[0];
  } else {
    value = value.match(/^(?:(?!\\[nrt])[^\s"'`<>])*/)[0];
    const next = value.search(/[,;&|)\]}](?:$|["')\]}]|[\w.\\"'-]+\\?["']?[:=])|&/);
    if (next > 0) value = value.slice(0, next);
    if (kind !== 'option') value = value.replace(/(?<![)\]},.;:])[)\]},.;:]+$/, '');
  }
  value = value.trimEnd();
  const words = value.split(/\s+/), first = words[0].toLowerCase().replace(/(?<![.,;:!?)])[.,;:!?)]+$/, '');
  if (value.length < 4 || isMask(value) || isVariable(value) || NOTHING.test(value.replace(/,$/, '')) || isPlaceholder(value) || /^your[-_][\w-]+$/i.test(value) || STATES.has(first) && (words.length > 1 || !env)) return null;
  if (isCode(value) || /^[\w$.]+ (?:[+*%&|?<>]{1,2}|as) /.test(value) || !env && sign === '=' && /^[A-Za-z_$][\w$]*\(/.test(value) || /^\$[A-Za-z_]\w*$/.test(value) && (!/\d/.test(value) || isSecretName(value))) return null;
  if (!env && value === name || codeLine.test(before + name)) return null;
  if (isWorkingFolder(name, value) || /^\/run\/secrets\//.test(value)) return null;
  // A variable of a program: { token: newToken }, but not DB_PASSWORD=mysecretpassword
  if (!env && (/^[a-z][a-z\d]*[A-Z][A-Za-z\d]*$/.test(value) || /^[A-Z][A-Z\d_]*$/.test(value)) && isSecretName(value)) return null;
  // Declarations and calls: login(user: string, key: KeyObject), { id: uid(), privateKey: priv }
  const line = before + rest;
  if (!env && !kind && (sign === ':' && /[(){}<>;]|,\s*$/.test(line) && isType(value) || /[(;]|=>|,\s*$/.test(line) && /^[A-Za-z_$][\w$]*$/.test(value) && !looksMadeUp(value))) return null;
  if (!env && /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\.\w*(?:token|secret|password|passphrase|pass|key)$/i.test(value)) return null;
  if (isCount(name, value)) return null;
  // "secret:        Manage GitHub secrets" in a list of commands
  if (!kind && words.length > 2 && /[ \t]{2}$/.test(text.slice(at - 2, at)) && /^\p{Lu}[\p{L} ]+$/u.test(value) && words.some(word => wordsOf(name).includes(word.toLowerCase().replace(/s$/, '')))) return null;
  const spaced = sign === ':' && /[ \t]$/.test(text.slice(at - 1, at));
  if (kind === 'option') return PROSE.has(first) || sentence.test(rest) || isDescription(rest, name, gap, optionLine) ? null : [at, at + value.length];
  if (!spaced && sign) return [at, at + value.length];
  if (PROSE.has(first) && words.length > 1) return null;
  // In the middle of a sentence, a word behind "password: " has to look like one, unless the line is a list of such pairs.
  const isList = /[:=](?:(?=\s)|(?<![:=]\s*[^\s,;]*?[:=]))\s*[^\s,;]+\s*(?!\s)[,;|]?\s*$/.test(before) && !/\b(?:unexpected|invalid|missing|expected|illegal|unknown|expired|wrong|bad)\s+$/i.test(before);
  if (kind || (starts && (words.length < 2 || !/^\p{Lu}\p{Ll}+$/u.test(name) || looksMadeUp(words[0]))) || isList || looksMadeUp(value)) return [at, at + value.length];
  return null;
}

function findAssignments(text) {
  const found = [], lines = new Lines(text);
  const add = (name, at, options) => {
    const range = valueAt(text, at, name, { ...options, lines });
    if (!range) return;
    found.push({ start: range[0], end: range[1], preview: name + (options.kind === 'option' ? ' …' : ' = …') });
    last = range[1];
  };
  const lineBefore = index => { const part = text.slice(Math.max(0, index - 300), index); return part.slice(part.lastIndexOf('\n') + 1); };
  let last = 0;
  for (const match of text.matchAll(named)) {
    if (match.index < last) continue;
    const [whole, raw, , sign] = match, name = raw.replace(/^[-$.]*/, '');
    if (!name || !isSecretName(name)) continue;
    const before = lineBefore(match.index);
    if (!before.endsWith('${') && isSecretName(name, before)) add(name, match.index + whole.length, { sign, before, crossed: whole.includes('\n') });
  }
  for (const [i, pattern] of pairs.entries()) for (const match of text.matchAll(pattern)) {
    const { name } = match.groups;
    if (isSecretName(name)) add(name, match.index + match[0].length, { sign: '', before: i ? '' : lineBefore(match.index), kind: ['pair', 'pair', 'pair', 'pair', 'element', 'option'][i], line: i === 5 ? lineBefore(match.index) : '', gap: match[0].match(/(?<![ \t])[ \t]*$/)[0].replace(/\t/g, '  ').length });
  }
  return found;
}

// ---- Together ----

const order = ['Private key', ...tokens.map(([type]) => type), 'Connection string password', 'Authorization header', 'Password assignment'];
export function findSecrets(text) {
  const all = findKeys(text).map(range => ({ ...range, type: 'Private key', severity: 'Critical', preview: text.slice(range.start, range.start + 32).split(/\r?\n|\\n/, 1)[0] + '…' }));
  const endOfRow = rowReader(text), endOfJwt = jwtReader(text);
  anyToken.lastIndex = 0;
  for (let match; match = anyToken.exec(text);) {
    if (!isKey(match[0])) continue;
    const [type, , severity] = tokens[match.slice(1).findIndex(Boolean)], start = match.index;
    let end = start + match[0].length;
    if (type === 'JWT') end = endOfJwt(start);
    else if (match[0].length >= TOKEN_LIMIT) end = endOfRow(end);
    anyToken.lastIndex = end || start + 3;
    if (end) all.push({ start, end, type, severity, preview: shorten(text.slice(start, end)) });
  }
  for (const login of logins) for (const { 0: whole, 1: address, 2: secret, index } of text.matchAll(login)) {
    if (!isPort(text, index, secret) && !isVariable(secret.slice(0, -1)) && !isMask(secret.slice(0, -1))) all.push({ start: index, end: index + whole.length, type: 'Connection string password', severity: 'High', preview: address + '…@' });
  }
  const addValue = (type, severity, match, accept, command = match.index) => {
    let [start, end] = match.indices.groups.secret, value = match.groups.secret;
    const mark = /^(\\?["']).*\1$/.exec(value)?.[1].length;
    if (mark) { value = value.slice(mark, -mark); start += mark; end -= mark; }
    if (isMask(value) || isVariable(value) || accept && !accept(value) || /^\$[A-Za-z_]\w*$/.test(value)) return;
    if (accept) end -= value.length - value.replace(/(?<![.,;:)])[.,;:)]+$/, '').length;
    all.push({ start, end, type, severity, lead: [command, start] });
  };
  for (const [type, pattern, severity, accept] of others) for (const match of text.matchAll(pattern)) addValue(type, severity, match, accept);
  for (const [match, command] of findCurlLogins(text)) addValue('Password assignment', 'Medium', match, null, command);
  for (const range of findAssignments(text)) all.push({ ...range, type: 'Password assignment', severity: 'Medium' });

  // The same value may stand elsewhere without a name in front of it.
  const known = new Map();
  for (const { start, end, type, severity, preview, lead } of all) {
    const value = text.slice(start, end);
    if (type !== 'Connection string password' && value.length >= 8 && value.length <= 500 && looksMadeUp(value) && !/^[A-Za-z_.]+$/.test(value) && !isType(value)) known.set(value, { type, severity, preview, lead });
  }
  if (known.size) {
    for (const pattern of [/[^\s"'`,;<>()[\]{}=:@&\\]{8,500}/g, /[^\s"'`]{8,500}/g]) for (const { 0: value, index } of text.matchAll(pattern)) {
      if (known.has(value)) all.push({ start: index, end: index + value.length, ...known.get(value) });
    }
  }

  // Overlapping finds are one: the most exact type names it, and all of it is covered.
  all.sort((a, b) => a.start - b.start || b.end - a.end);
  const found = [];
  for (const item of all) {
    const last = found.at(-1);
    if (!last || item.start >= last.end) { found.push(item); continue; }
    const better = order.indexOf(item.type) < order.indexOf(last.type) ? item : last;
    found[found.length - 1] = { ...better, start: last.start, end: Math.max(last.end, item.end) };
  }
  // For a password in a command, the preview is the command in front of it, without the other values that were found there.
  return found.map(({ lead, ...item }) => (lead ? { ...item, preview: hideFound(text, found, lead).trim().replace(/\s+/g, ' ').slice(0, 40) + ' …' } : item));
}
function hideFound(text, found, [from, end]) {
  const to = Math.min(end, from + 1000); // Only the first words are shown.
  let low = 0, high = found.length;
  while (low < high) { const middle = low + high >> 1; if (found[middle].end <= from) low = middle + 1; else high = middle; }
  let shown = '', at = from;
  for (; found[low]?.start < to; low++) { shown += text.slice(at, Math.max(at, found[low].start)) + '…'; at = found[low].end; }
  return shown + text.slice(at, Math.max(at, to));
}

// Databases store one text directly behind another: "githubghp_…". What stands in front of a token is looked at only where one begins, so
// files with long rows take no longer than other text. The limit for the lengths has the same reason.
const joinedToken = new RegExp(`(?=${tokens.map(([type, pattern]) => type === 'JWT' ? `(${pattern})` : `(?:${upTo(pattern, 100)})`).join('|')})(?<=[A-Za-z0-9])`, 'g');
// Pictures and other data in Base64 or Base32 hold the short beginnings by chance, once in several hundred thousand letters. Behind more than
// 60 such letters, one of these counts only with a sign in it that the letters in front do not have, or when the row ends with a whole token.
const shortStart = /gh[pousr]_|AIza|sk-(?!(?:proj|ant|or-v1|svcacct|admin)-)|hf_/y, capitalStart = /A[KS]IA/y;
const wholeToken = /(?:A[KS]IA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36}|AIza[\w-]{35}|sk-[A-Za-z0-9]{48}|hf_[A-Za-z0-9]{34})(?![\w-])/y;
function isJoined(text, at) {
  const [row] = text.slice(Math.max(0, at - 400), at).match(/(?<![\w-])[\w-]*$/), near = row.slice(-60);
  if (row.length < 62 || !/\d/.test(near)) return true;
  const isSmall = /[a-z]/.test(near), start = isSmall ? shortStart : capitalStart;
  if (!(isSmall ? /[A-Z]/ : /[G-Z]/).test(near) || !/[_-]/.test(row) && /[_-]/.test(text.slice(at, at + 4))) return true;
  start.lastIndex = wholeToken.lastIndex = at;
  return !start.test(text) || wholeToken.test(text);
}
function splitJoined(text) {
  const endOfJwt = jwtReader(text), pieces = [];
  let last = 0, start = 0;
  for (const { 1: jwt, index } of text.matchAll(joinedToken)) {
    // The first part of a JWT can hold "eyJ" again.
    if (jwt ? index < last || !(last = endOfJwt(index)) : !isJoined(text, index)) continue;
    pieces.push(text.slice(start, index));
    start = index;
  }
  return [...pieces, text.slice(start)].join('\n');
}
const isProgram = bytes => /^(?:\0asm|\x7fELF|MZ|[\xce\xcf]\xfa\xed\xfe|\xca\xfe\xba\xbe)/.test(String.fromCharCode(...bytes.subarray(0, 4)));
// Rows of at least eight letters and signs, one per line. step 2: with a zero byte behind each one, as Windows programs store them.
function readableRows(bytes, step) {
  const out = new Uint8Array(bytes.length * 9 / 8 + 1);
  let length = 0;
  for (let start = 0, at; start < bytes.length; start = Math.max(at, start + 1)) {
    for (at = start; at < bytes.length && (bytes[at] > 31 && bytes[at] < 127 || bytes[at] === 9 || bytes[at] === 10 || bytes[at] === 13) && (step === 1 || bytes[at + 1] === 0); at += step);
    if (at - start < 8 * step) continue;
    for (let i = start; i < at; i += step) out[length++] = bytes[i];
    out[length++] = 10;
  }
  return new TextDecoder().decode(out.subarray(0, length));
}
export function findSecretsInBinary(bytes) {
  // The names of settings in a program are not followed by their values.
  const program = isProgram(bytes);
  return findSecrets(splitJoined(readableRows(bytes, 1) + readableRows(bytes, 2))).filter(({ type }) => !program || type !== 'Password assignment');
}
