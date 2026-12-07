import { text, field, files, number, choice, tool, toggle, lines, utf8, decoder, download, asHex, fromHex, fromBase64, toBase64, pretty, bytesOf, requireFile, randomInt } from './schema.js';

export const tools = {};
const editor = text();
const map = (id, description, run, extra = [], live = true) => { tools[id] = tool(description, [editor, ...extra], values => run(values.input, values), { live }); };
const escapeHTML = value => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const decodeHTML = value => {
  const textarea = document.createElement('textarea');
  textarea.innerHTML = value.replaceAll('<', '&lt;');
  return textarea.value;
};
const fromCode = value => {
  if (!Number.isInteger(value) || value < 0 || value > 0x10ffff) throw new Error('A code point is outside the Unicode range.');
  return String.fromCodePoint(value);
};
const byteFormat = (value, base, pad) => Array.from(utf8(value), byte => byte.toString(base).padStart(pad, '0')).join(' ');
function parseBytes(value, base) {
  const pattern = { 2: /^[01]+$/, 8: /^[0-7]+$/, 10: /^\d+$/ }[base];
  const parts = value.trim().split(/[\s,]+/).filter(Boolean);
  if (parts.some(part => !pattern.test(part) || parseInt(part, base) > 255)) throw new Error('Enter valid byte values.');
  return decoder.decode(Uint8Array.from(parts, part => parseInt(part, base)));
}
const codecs = [
  ['url-encoder', 'Percent-encode text for a URL.', encodeURIComponent],
  ['url-decoder', 'Decode percent escapes into readable text.', input => decodeURIComponent(input.replaceAll('+', ' '))],
  ['html-entities', 'Escape special characters as HTML entities.', escapeHTML],
  ['html-decode', 'Decode named and numeric HTML entities.', decodeHTML],
  ['hex-encoder', 'Encode Unicode text as hexadecimal UTF-8 bytes.', input => asHex(utf8(input))],
  ['hex-decoder', 'Decode hexadecimal bytes as UTF-8 text.', input => decoder.decode(fromHex(input))],
  ['rot13', 'Rotate Latin letters by thirteen positions.', input => input.replace(/[A-Za-z]/g, char => String.fromCharCode((char.charCodeAt(0) - (char < 'a' ? 65 : 97) + 13) % 26 + (char < 'a' ? 65 : 97)))],
  ['unicode-inspector', 'Inspect each Unicode character and its UTF-8 bytes.', input => ({ table: { headers: ['Character', 'Code point', 'UTF-8 bytes'], rows: [...input].map(char => [char, 'U+' + char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'), asHex(utf8(char)).match(/../g).join(' ')]) } })],
  ['regex-escape', 'Escape special characters for a literal regular expression.', input => input.replace(/[.*+?${}()|[\]\\]/g, '\\$&')],
];
for (const [id, desc, run] of codecs) map(id, desc, run);
for (const [id, base, pad] of [['binary-converter', 2, 8], ['octal-converter', 8, 3], ['ascii-converter', 10, 1]]) {
  map(id, 'Convert text to byte values or decode the bytes as UTF-8.', (input, { mode }) => mode === 'Encode' ? byteFormat(input, base, pad) : parseBytes(input, base), [choice('mode', 'Direction', ['Encode', 'Decode'])]);
}
for (const id of ['unicode-converter', 'code-point-converter']) {
  map(id, 'Convert between Unicode characters and code point numbers.', (input, { mode }) => mode === 'Encode' ?
    [...input].map(char => 'U+' + char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')).join(' ') :
    input.trim().split(/[\s,]+/).filter(Boolean).map(value => {
      if (!/^(?:U\+|0x|\\u)?[A-Fa-f0-9]{1,6}$/.test(value)) throw new Error('Enter hexadecimal code points such as U+1F600.');
      return fromCode(Number.parseInt(value.replace(/^(?:U\+|0x|\\u)/i, ''), 16));
    }).join(''), [choice('mode', 'Direction', ['Encode', 'Decode'])]);
}
tools.base64 = tool('Encode text or a file as Base64 or a data URL.', [editor, files('', false, 'Open file'), choice('format', 'Output', ['Base64', 'Data URL', 'Base64URL'])], async ({ input, files, format }) => {
  const file = files[0];
  const content = toBase64(file ? await bytesOf(file) : utf8(input));
  if (format === 'Data URL') return 'data:' + (file?.type || 'text/plain;charset=utf-8') + ';base64,' + content;
  return format === 'Base64URL' ? content.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '') : content;
});
map('base64-decode', 'Decode Base64, Base64URL or a data URL to text or a file.', input => {
  const bytes = fromBase64(input);
  return { text: decoder.decode(bytes), files: [download('decoded.bin', bytes)] };
});
map('base32-encoder', 'Encode text as RFC 4648 Base32 or decode Base32 back to text.', (input, { mode }) => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  if (mode === 'Decode') {
    const normalized = input.replace(/\s/g, '').replace(/=+$/, '').toUpperCase();
    if (/[^A-Z2-7]/.test(normalized) || [1, 3, 6].includes(normalized.length % 8)) throw new Error('Enter valid Base32.');
    const bits = [...normalized].map(char => alphabet.indexOf(char).toString(2).padStart(5, '0')).join('');
    return decoder.decode(Uint8Array.from(bits.match(/.{8}/g) || [], chunk => parseInt(chunk, 2)));
  }
  const bits = [...utf8(input)].map(byte => byte.toString(2).padStart(8, '0')).join('');
  const value = (bits.match(/.{1,5}/g) || []).map(chunk => alphabet[parseInt(chunk.padEnd(5, '0'), 2)]).join('');
  return value.padEnd(Math.ceil(value.length / 8) * 8, '=');
}, [choice('mode', 'Direction', ['Encode', 'Decode'])]);
const morse = Object.fromEntries(Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', (char, i) => [char, '.- -... -.-. -.. . ..-. --. .... .. .--- -.- .-.. -- -. --- .--. --.- .-. ... - ..- ...- .-- -..- -.-- --.. ----- .---- ..--- ...-- ....- ..... -.... --... ---.. ----.'.split(' ')[i]]));
map('morse-code', 'Translate letters and digits to and from Morse code.', (input, { mode }) => mode === 'Encode' ?
  [...input.toUpperCase()].map(char => /\s/.test(char) ? '/' : morse[char] || char).join(' ') :
  input.trim().split(/\s+/).map(symbol => symbol === '/' ? ' ' : Object.keys(morse).find(char => morse[char] === symbol) || symbol).join(''), [choice('mode', 'Direction', ['Encode', 'Decode'])]);
tools['uuid-generator'] = tool('Generate cryptographically random UUID v4 or time-ordered UUID v7 values.', [choice('version', 'Version', ['v4', 'v7']), number('count', 'Quantity', 5, { min: 1, max: 1000 })], ({ version, count }) => Array.from({ length: count }, () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  if (version === 'v7') {
    let now = BigInt(Date.now());
    for (let i = 5; i >= 0; i--) {
      bytes[i] = Number(now & 255n);
      now >>= 8n;
    }
  }
  bytes[6] = (bytes[6] & 15) | (version === 'v7' ? 112 : 64);
  bytes[8] = (bytes[8] & 63) | 128;
  return asHex(bytes).replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
}).join('\n'));
tools['nanoid-generator'] = tool('Generate short random identifiers with a custom alphabet.', [field('alphabet', 'Alphabet', '_-0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'), number('size', 'Characters per ID', 21, { min: 1, max: 1024 }), number('count', 'Quantity', 5, { min: 1, max: 100 })], ({ alphabet, size, count }) => {
  const unique = [...new Set(alphabet)];
  if (unique.length < 2) throw new Error('Use at least two different characters.');
  return Array.from({ length: count }, () => Array.from({ length: size }, () => unique[randomInt(unique.length)]).join('')).join('\n');
});

function regexWork(values) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./regex-worker.js', import.meta.url), { type: 'module' });
    const timer = setTimeout(() => finish(new Error('The expression took too long. Try a simpler pattern or smaller input.')), 1500);
    function finish(error, result) {
      clearTimeout(timer);
      worker.terminate();
      if (error) reject(error);
      else resolve(result);
    }
    worker.onmessage = ({ data }) => finish(data.error && new Error(data.error), data.output);
    worker.onerror = () => finish(new Error('The regex worker could not start.'));
    worker.postMessage(values);
  });
}
const regexFields = [text('input', 'Test text'), field('pattern', 'Pattern', '\\d+', 'text', { placeholder: '\\d+' }), field('flags', 'Flags', 'g')];
tools['regex-tester'] = tool('Test matches and capture groups or preview replacements.', [...regexFields, choice('mode', 'Action', ['Match', 'Replace', 'Split']), field('replacement', 'Replacement')], regexWork);
tools['regex-splitter'] = tool('Split text around regular expression matches.', regexFields, values => regexWork({ ...values, mode: 'Split' }));
tools['regex-match-extractor'] = tool('Extract matching text with positions and capture groups.', regexFields, values => regexWork({ ...values, mode: 'Match' }));
tools['regex-library'] = tool('Look up practical regular expression examples.', [choice('key', 'Pattern', ['Email-like address', 'ISO date', 'HTTP URL', 'IPv4-like address', 'UUID', 'Hex color', 'Integer'])], ({ key }) => ({
  'Email-like address': String.raw`[^\s@]+@[^\s@]+\.[^\s@]+`, 'ISO date': String.raw`\b\d{4}-\d{2}-\d{2}\b`,
  'HTTP URL': String.raw`https?:\/\/[^\s<>]+`, 'IPv4-like address': String.raw`\b(?:\d{1,3}\.){3}\d{1,3}\b`, UUID: '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}',
  'Hex color': '#(?:[A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})\\b', Integer: String.raw`[+-]?\d+`,
})[key]);

for (const id of ['timestamp-converter', 'unix-timestamp', 'iso-8601-formatter']) {
  tools[id] = tool('Convert dates between ISO 8601 and Unix seconds or milliseconds.', [field('value', 'Timestamp or date', '', 'text', { placeholder: '2026-01-01T00:00:00Z or 1767225600' })], ({ value }) => {
    const source = value.trim();
    const date = !source ? new Date() : /^-?\d+(?:\.\d+)?$/.test(source) ? new Date(Number(source) * (Math.abs(Number(source)) < 1e11 ? 1000 : 1)) : new Date(source);
    if (Number.isNaN(+date)) throw new Error('Enter a valid date or timestamp.');
    return { stats: { 'ISO 8601': date.toISOString(), 'Unix seconds': Math.floor(+date / 1000), 'Unix milliseconds': +date, Local: date.toLocaleString() } };
  });
}
const urlInput = [field('url', 'URL', '', 'text', { placeholder: 'https://example.test/page?utm_source=newsletter' })];
tools['url-parser'] = tool('Break a URL into its origin, path, query and fragment.', urlInput, ({ url }) => {
  const parsed = new URL(url);
  return { stats: { Origin: parsed.origin, Protocol: parsed.protocol, Host: parsed.hostname, Port: parsed.port || 'Default', Path: parsed.pathname, Fragment: parsed.hash || '—' }, table: { headers: ['Query key', 'Value'], rows: [...parsed.searchParams] } };
});
for (const id of ['url-cleaner', 'utm-cleaner']) tools[id] = tool('Strip common tracking parameters from a URL.', urlInput, ({ url }) => {
  const parsed = new URL(url);
  for (const key of [...parsed.searchParams.keys()]) {
    if (/^utm_|^(?:fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|_ga)$/i.test(key)) parsed.searchParams.delete(key);
  }
  return parsed.toString();
});
map('query-string-parser', 'Decode a query string into its key-value pairs.', input => ({ table: { headers: ['Key', 'Value'], rows: [...new URLSearchParams(input.includes('?') ? input.split('?').slice(1).join('?').split('#')[0] : input)] } }));
map('query-string-builder', 'Encode one key=value pair per line into a query string.', input => new URLSearchParams(lines(input).filter(line => line.includes('=')).map(line => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1)])).toString());
tools['utm-builder'] = tool('Build a campaign URL with UTM parameters.', [...urlInput, ...['source', 'medium', 'campaign', 'term', 'content'].map(key => field(key, 'UTM ' + key))], values => {
  const url = new URL(values.url);
  for (const key of ['source', 'medium', 'campaign', 'term', 'content']) if (values[key]) url.searchParams.set('utm_' + key, values[key]);
  return url.toString();
});
tools['github-url-parser'] = tool('Extract repository information and clone or raw-file URLs.', urlInput, ({ url }) => {
  const parsed = new URL(url);
  if (parsed.hostname !== 'github.com') throw new Error('Enter a github.com repository URL.');
  const [owner, repoName, kind, branch = 'HEAD', ...file] = parsed.pathname.split('/').filter(Boolean);
  if (!owner || !repoName) throw new Error('Enter a repository URL.');
  const repo = repoName.replace(/\.git$/, '');
  return { stats: { Owner: owner, Repository: repo, Branch: branch, Path: file.join('/') || '—' }, text: `Clone: https://github.com/${owner}/${repo}.git\nArchive: https://github.com/${owner}/${repo}/archive/${branch}.zip` + (kind === 'blob' && file.length ? `\nRaw: https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${file.join('/')}` : '') };
});

const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const requestFields = [...urlInput, choice('method', 'Method', methods), text('headers', 'Headers (one per line)'), text('body', 'Request body')];
function requestHeaders(value) {
  return lines(value).filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()]);
}
function requestCode({ url, method, headers, body }, target) {
  if (!url.trim()) throw new Error('Enter the request URL.');
  const pairs = requestHeaders(headers);
  const quote = value => "'" + value.replaceAll("'", "'\"'\"'") + "'";
  if (target === 'cURL') return ['curl', '-X ' + method, quote(url), ...pairs.map(([key, val]) => '-H ' + quote(key + ': ' + val)), ...(body ? ['--data-raw ' + quote(body)] : [])].join(' ');
  if (target === 'HTTPie') return ['http', method, quote(url), ...pairs.map(([key, val]) => quote(key + ':' + val)), ...(body ? ['--raw ' + quote(body)] : [])].join(' ');
  const config = { method, ...(pairs.length ? { headers: Object.fromEntries(pairs) } : {}), ...(body ? { [target === 'Axios' ? 'data' : 'body']: body } : {}) };
  return target === 'Axios' ? `const response = await axios(${pretty({ url, ...config })});\nconsole.log(response.data);` : `const response = await fetch(${JSON.stringify(url)}, ${pretty(config)});\nconsole.log(await response.text());`;
}
for (const [id, target] of Object.entries({ 'curl-generator': 'cURL', 'fetch-generator': 'Fetch', 'axios-generator': 'Axios', 'httpie-generator': 'HTTPie' })) {
  tools[id] = tool(`Generate a ${target} request from a URL, headers and body.`, requestFields, values => requestCode(values, target));
}
tools['curl-converter'] = tool('Convert a common cURL invocation into Fetch, Axios or HTTPie code.', [text('input', 'cURL command'), choice('target', 'Target', ['Fetch', 'Axios', 'HTTPie'])], ({ input, target }) => {
  const args = (input.replace(/\\\r?\n/g, ' ').match(/'[^']*'|"(?:(?:\\.)|[^"\\])*"|[^\s]+/g) || []).map(part => /^['"]/.test(part) ? part.slice(1, -1) : part);
  if (args.shift() !== 'curl') throw new Error('Enter a cURL command.');
  let url = '';
  let method = 'GET';
  let explicitMethod = false;
  let body = '';
  const headers = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (['-X', '--request'].includes(arg)) { method = args[++i]; explicitMethod = true; }
    else if (['-H', '--header'].includes(arg)) headers.push(args[++i]);
    else if (['-d', '--data', '--data-raw', '--data-binary', '--json'].includes(arg)) {
      body = args[++i];
      if (!explicitMethod) method = 'POST';
      if (arg === '--json') headers.push('Content-Type: application/json', 'Accept: application/json');
    } else if (arg === '--url') url = args[++i];
    else if (/^https?:\/\//i.test(arg)) url = arg;
    else if (!['-s', '--silent', '-L', '--location', '--compressed'].includes(arg)) throw new Error('Unsupported cURL argument: ' + arg);
  }
  return requestCode({ url, method, headers: headers.join('\n'), body }, target);
});
const status = { 100: 'Continue', 101: 'Switching Protocols', 200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 206: 'Partial Content', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 307: 'Temporary Redirect', 308: 'Permanent Redirect', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 409: 'Conflict', 410: 'Gone', 413: 'Content Too Large', 415: 'Unsupported Media Type', 418: "I'm a teapot", 422: 'Unprocessable Content', 429: 'Too Many Requests', 500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout' };
const mime = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', xml: 'application/xml', csv: 'text/csv', txt: 'text/plain', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', pdf: 'application/pdf', zip: 'application/zip', mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm', wasm: 'application/wasm', woff2: 'font/woff2' };
function lookup(description, headers, items) {
  return tool(description, [field('query', 'Filter')], ({ query }) => ({ table: { headers, rows: Object.entries(items).filter(row => row.join(' ').toLowerCase().includes(query.toLowerCase())) } }), { auto: true, live: true });
}
tools['http-status'] = lookup('Look up standard HTTP status codes.', ['Code', 'Meaning'], status);
tools['mime-lookup'] = lookup('Look up media types by extension.', ['Extension', 'Media type'], mime);
tools['http-headers-reference'] = lookup('Look up commonly used HTTP headers.', ['Header', 'Purpose'], {
  Accept: 'Preferred response media types', Authorization: 'Request credentials', 'Cache-Control': 'Caching directives', 'Content-Type': 'Body media type', 'Content-Length': 'Body size in bytes',
  Cookie: 'Request cookies', ETag: 'Entity validator', 'If-None-Match': 'Conditional request validator', Location: 'Redirect or new resource URL', Origin: 'Request origin', Referer: 'Referring page', 'Set-Cookie': 'Store a cookie', 'User-Agent': 'Client description', Vary: 'Cache key dimensions',
});
tools['git-commands'] = lookup('Find common Git commands and their purposes.', ['Command', 'Purpose'], {
  'git status --short': 'Show working tree changes', 'git log --oneline --graph': 'Inspect history', 'git diff --staged': 'Review staged changes', 'git switch -c <branch>': 'Create and switch to a branch',
  'git restore --staged <file>': 'Unstage a file', 'git revert <commit>': 'Record an inverse commit', 'git fetch --prune': 'Refresh remote-tracking branches', 'git stash push -u': 'Temporarily store changes', 'git bisect start': 'Start narrowing down a regression',
});
tools['gitignore-generator'] = tool('Compose common ignore rules for development projects.', [toggle('node', 'Node.js', true), toggle('python', 'Python'), toggle('rust', 'Rust'), toggle('ide', 'IDE settings', true), toggle('os', 'OS and environment files', true)], options => Object.entries({
  node: 'node_modules/\ndist/\ncoverage/', python: '.venv/\n__pycache__/\n*.py[cod]\n.pytest_cache/', rust: 'target/', ide: '.idea/\n.vscode/', os: '.DS_Store\nThumbs.db\n.env\n.env.local',
}).filter(([key]) => options[key]).map(([, value]) => value).join('\n\n') + '\n');
tools['conventional-commit'] = tool('Compose a Conventional Commit message.', [choice('type', 'Type', ['feat', 'fix', 'docs', 'refactor', 'test', 'chore', 'perf', 'build', 'ci', 'style']), field('scope', 'Scope'), field('subject', 'Summary'), text('body', 'Details'), toggle('breaking', 'Breaking change')], ({ type, scope, subject, body, breaking }) => `${type}${scope ? '(' + scope + ')' : ''}${breaking ? '!' : ''}: ${subject.trim()}${body.trim() ? '\n\n' + body.trim() : ''}`);
tools['git-branch-name'] = tool('Convert an issue title into a Git branch name.', [field('title', 'Issue title'), choice('prefix', 'Prefix', ['feature', 'fix', 'chore', 'docs', 'none'])], ({ title, prefix }) => (prefix === 'none' ? '' : prefix + '/') + (title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z0-9]+/g) || []).join('-'));
map('semver-parser', 'Inspect the parts of a semantic version.', async input => {
  const semver = await import('semver');
  const value = semver.parse(input.trim());
  if (!value) throw new Error('Enter a valid semantic version.');
  return { stats: { Major: value.major, Minor: value.minor, Patch: value.patch, Prerelease: value.prerelease.join('.') || '—', Build: value.build.join('.') || '—' } };
}, [], false);
tools['semver-calculator'] = tool('Increment or compare semantic versions and check ranges.', [field('version', 'Version', '1.2.3'), choice('action', 'Action', ['major', 'minor', 'patch', 'prerelease', 'Compare', 'Satisfies range']), field('other', 'Second version or range')], async ({ version, action, other }) => {
  const semver = await import('semver');
  if (!semver.valid(version)) throw new Error('Enter a valid semantic version.');
  if (action === 'Compare') return ['Previous version', 'Same version', 'Later version'][semver.compare(version, other) + 1];
  if (action === 'Satisfies range') return String(semver.satisfies(version, other));
  return semver.inc(version, action);
});
tools['ascii-table'] = tool('Make a fixed-width text table from comma-separated rows.', [text('input', 'CSV')], async ({ input }) => {
  const { default: Papa } = await import('papaparse');
  const { data } = Papa.parse(input, { skipEmptyLines: true });
  const widths = data.reduce((widths, row) => { row.forEach((cell, i) => { widths[i] = Math.max(widths[i] || 0, cell.length); }); return widths; }, []);
  const rule = '+' + widths.map(width => '-'.repeat(width + 2)).join('+') + '+';
  return [rule, ...data.flatMap((row, i) => ['| ' + widths.map((width, j) => (row[j] || '').padEnd(width)).join(' | ') + ' |', ...(i === 0 ? [rule] : [])]), rule].join('\n');
});
tools['chmod-calculator'] = tool('Convert octal Unix permissions to symbolic mode and back.', [field('mode', 'Mode', '755', 'text', { placeholder: '755 or rwxr-xr-x' })], ({ mode }) => {
  if (/^[0-7]{3}$/.test(mode)) return { stats: { Octal: mode, Symbolic: [...mode].map(n => [4, 2, 1].map((bit, i) => Number(n) & bit ? 'rwx'[i] : '-').join('')).join('') } };
  if (!/^(?:[r-][w-][x-]){3}$/.test(mode)) throw new Error('Enter three octal digits or nine symbolic permission characters.');
  return { stats: { Symbolic: mode, Octal: mode.match(/.{3}/g).map(part => [...part].reduce((sum, char, i) => sum + (char !== '-' ? 4 >> i : 0), 0)).join('') } };
});
for (const id of ['sql-formatter', 'sql-minifier']) {
  map(id, id === 'sql-formatter' ? 'Format SQL with your preferred dialect.' : 'Compact SQL while preserving quoted strings.', async (input, { dialect }) => {
    if (id === 'sql-minifier') {
      const tokens = input.match(/--[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\$([A-Za-z_]\w*|)\$[\s\S]*?\$\1\$|\s+|[^\s]/g) || [];
      return tokens.map(token => /^--/.test(token) ? token + '\n' : /^\s+$/.test(token) ? ' ' : token).join('').replace(/\n +/g, '\n').trim();
    }
    const { format } = await import('sql-formatter');
    return format(input, { language: dialect, keywordCase: 'upper' });
  }, id === 'sql-formatter' ? [choice('dialect', 'SQL dialect', ['sql', 'postgresql', 'mysql', 'sqlite', 'bigquery', 'tsql'])] : [], false);
}
for (const id of ['yaml-formatter', 'yaml-json']) {
  map(id, 'Parse YAML and convert between YAML and JSON.', async (input, { mode }) => {
    const yaml = await import('yaml');
    return mode === 'JSON to YAML' ? yaml.stringify(JSON.parse(input)) : mode === 'YAML to JSON' ? pretty(yaml.parse(input, { maxAliasCount: 100 })) : yaml.stringify(yaml.parse(input, { maxAliasCount: 100 }));
  }, [choice('mode', 'Conversion', id === 'yaml-formatter' ? ['Format YAML', 'YAML to JSON'] : ['YAML to JSON', 'JSON to YAML'])], false);
}
for (const id of ['xml-formatter', 'xml-validator']) {
  map(id, id === 'xml-validator' ? 'Check whether XML is well formed.' : 'Indent and format XML markup.', async input => {
    const { XMLValidator } = await import('fast-xml-parser');
    const result = XMLValidator.validate(input);
    if (result !== true) throw new Error(result.err.msg + ' (line ' + result.err.line + ')');
    if (id === 'xml-validator') return 'Valid XML.';
    // Formatting mixed content changes the underlying document. Preserve those subtrees.
    const doc = new DOMParser().parseFromString(input, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('The XML document could not be parsed.');
    const serializer = new XMLSerializer();
    function indent(node, depth) {
      const pad = '  '.repeat(depth);
      if (node.nodeType !== 1 || !node.children.length || [...node.childNodes].some(child => child.nodeType === 4 || child.nodeType === 3 && child.nodeValue.trim())) return pad + serializer.serializeToString(node);
      const tag = serializer.serializeToString(node.cloneNode(false)).replace(/\s*\/>$/, '>');
      const content = [...node.childNodes].filter(child => child.nodeType !== 3 || child.nodeValue.trim()).map(child => indent(child, depth + 1)).join('\n');
      return `${pad}${tag}\n${content}\n${pad}</${node.tagName}>`;
    }
    return [...doc.childNodes].map(node => indent(node, 0)).join('\n');
  }, [], false);
}
for (const lang of ['html', 'css']) {
  map(lang + '-formatter', `Format ${lang.toUpperCase()} with consistent indentation.`, async input => {
    const [prettier, plugin] = await Promise.all([import('prettier/standalone'), lang === 'html' ? import('prettier/plugins/html') : import('prettier/plugins/postcss')]);
    return prettier.format(input, { parser: lang, plugins: [plugin] });
  }, [], false);
}
map('html-minifier', 'Remove comments and formatting whitespace between block elements.', input => input.replace(/<!--[\s\S]*?-->|<(?:pre|textarea|script|style)\b[^>]*>[\s\S]*?<\/(?:pre|textarea|script|style)>/gi, match => match.startsWith('<!--') ? '' : match).replace(/(<\/(?:div|section|article|header|footer|main|ul|ol|li|p|h[1-6])>)\s+(?=<)/gi, '$1').trim());
map('css-minifier', 'Remove CSS comments and compact safe whitespace.', input => {
  const tokens = input.match(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|[^"'/]+|./gs) || [];
  return tokens.map(token => /^['"]/.test(token) ? token : token.startsWith('/*') ? ' ' : token.replace(/\s+/g, ' ').replace(/ *([{}:;,]) */g, '$1')).join('').trim();
}, [], false);
tools['browser-info'] = tool('Inspect the features your browser reports.', [], () => ({ stats: {
  Browser: navigator.userAgent, Languages: navigator.languages.join(', '), Platform: navigator.platform,
  'CPU threads': navigator.hardwareConcurrency, 'Screen size': `${screen.width} × ${screen.height}`,
  'Secure context': String(window.isSecureContext), 'Time zone': Intl.DateTimeFormat().resolvedOptions().timeZone,
} }), { auto: true });
map('user-agent', 'Identify the major components in a browser user-agent string.', input => {
  const userAgent = input || navigator.userAgent;
  const browser = userAgent.match(/(?:Edg|OPR|Firefox|Chrome|Version)\/[\d.]+/g)?.at(-1) || 'Unknown';
  const platform = userAgent.match(/\(([^)]+)\)/)?.[1] || 'Unknown';
  return { stats: { Browser: browser, Platform: platform, Mobile: /Mobile|Android/i.test(userAgent) ? 'Yes' : 'No' }, text: userAgent };
});
tools['keyboard-tester'] = tool('Press keys to inspect key codes and modifier states.', [], null, { widget: 'keyboard' });

const iplib = async () => (await import('ipaddr.js')).default;
function ipNumber(address) {
  return address.toByteArray().reduce((integer, value) => (integer << 8n) | BigInt(value), 0n);
}
function ipString(ipaddr, number, bits) {
  const bytes = Array.from({ length: bits / 8 }, (_, i) => Number(number >> BigInt(bits - (i + 1) * 8) & 255n));
  return ipaddr.fromByteArray(bytes).toString();
}
const cidrInput = [field('cidr', 'CIDR block', '192.168.1.0/24')];
async function cidr(value) {
  const ipaddr = await iplib();
  const [address, prefix] = ipaddr.parseCIDR(value.trim());
  const bits = address.kind() === 'ipv4' ? 32 : 128;
  const size = 1n << BigInt(bits - prefix);
  const first = ipNumber(address) / size * size;
  return { ipaddr, address, prefix, bits, size, first };
}
for (const id of ['subnet-calculator', 'ipv6-calculator']) tools[id] = tool('Inspect the network boundary and address range of a CIDR block.', id === 'ipv6-calculator' ? [field('cidr', 'IPv6 CIDR block', '2001:db8::/48')] : cidrInput, async ({ cidr: input }) => {
  const { ipaddr, prefix, bits, size, first } = await cidr(input);
  return { stats: { Network: ipString(ipaddr, first, bits) + '/' + prefix, First: ipString(ipaddr, first, bits), Last: ipString(ipaddr, first + size - 1n, bits), Addresses: size.toString(), ...(bits === 32 ? { 'Subnet mask': ipString(ipaddr, (1n << 32n) - size, 32), 'Usable hosts': (prefix >= 31 ? size : size - 2n).toString() } : {}) } };
});
tools['cidr-splitter'] = tool('Divide a network into equal smaller subnets.', [...cidrInput, number('target', 'New prefix length', 26, { min: 0, max: 128 })], async ({ cidr: input, target }) => {
  const { ipaddr, prefix, bits, first } = await cidr(input);
  if (target < prefix || target > bits || target - prefix > 12) throw new Error('Choose a larger prefix within the address size and at most 4,096 subnets.');
  const step = 1n << BigInt(bits - target);
  return Array.from({ length: 2 ** (target - prefix) }, (_, i) => ipString(ipaddr, first + BigInt(i) * step, bits) + '/' + target).join('\n');
});
tools['ip-range-to-cidr'] = tool('Cover an inclusive address range with the smallest set of CIDR blocks.', [field('start', 'First address', '192.168.1.0'), field('end', 'Last address', '192.168.1.255')], async ({ start, end }) => {
  const ipaddr = await iplib();
  const first = ipaddr.parse(start);
  const last = ipaddr.parse(end);
  const bits = first.kind() === 'ipv4' ? 32 : 128;
  if (first.kind() !== last.kind()) throw new Error('Use matching address families.');
  let cursor = ipNumber(first);
  const limit = ipNumber(last);
  if (cursor > limit) throw new Error('The end address comes before the start address.');
  const blocks = [];
  while (cursor <= limit) {
    let host = 0;
    while (host < bits && cursor % (2n << BigInt(host)) === 0n && cursor + (2n << BigInt(host)) - 1n <= limit) host++;
    blocks.push(ipString(ipaddr, cursor, bits) + '/' + (bits - host));
    cursor += 1n << BigInt(host);
  }
  return blocks.join('\n');
});
tools['ip-converter'] = tool('Convert IP addresses to integer, hex and expanded forms.', [field('input', 'IP address', '192.168.1.1')], async ({ input }) => {
  const ipaddr = await iplib();
  const address = ipaddr.parse(input.trim());
  const value = ipNumber(address);
  return { stats: { Address: address.toString(), Expanded: address.toNormalizedString(), Decimal: value.toString(), Hexadecimal: value.toString(16) } };
});

tools['cron-helper'] = tool('Build or inspect a five-field cron schedule.', [field('input', 'Cron expression', '0 8 * * 1-5')], ({ input }) => {
  const values = input.trim().split(/\s+/);
  const names = ['Minute', 'Hour', 'Day of month', 'Month', 'Day of week'];
  const ranges = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
  if (values.length !== 5) throw new Error('Enter the five cron fields.');
  const descriptions = values.map((value, i) => {
    const [min, max] = ranges[i];
    const valid = value.split(',').every(part => {
      const match = part.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
      if (!match || match[2] === '0') return false;
      if (match[1] === '*') return true;
      const [from, to = from] = match[1].split('-').map(Number);
      return from >= min && to <= max && from <= to;
    });
    if (!valid) throw new Error('Invalid ' + names[i].toLowerCase() + ' field.');
    return value === '*' ? 'Every value' : value.startsWith('*/') ? 'Every ' + value.slice(2) + ' values' : value;
  });
  return { stats: Object.fromEntries(names.map((name, i) => [name, descriptions[i]])), text: values.join(' ') };
});
