import { text, field, files, number, choice, toggle, tool, download, lines, utf8, toBase64, fromBase64 } from './schema.js';

export const tools = {};

// --- List converter ---
const DELIMS = { Comma: /,/g, Newline: /\n/g, Semicolon: /;/g, Pipe: /\|/g, Space: /\s+/g, Tab: /\t/g };
const DELIM_OUT = { Comma: ', ', Newline: '\n', Semicolon: '; ', Pipe: ' | ', Space: ' ', Tab: '\t', 'JSON array': null };
tools['list-converter'] = tool('Convert lists between delimiters, with optional sort, dedupe, and cleanup.', [
  text('input', 'List', 'banana, apple, cherry, apple'), choice('from', 'Split on', ['Comma', 'Newline', 'Semicolon', 'Pipe', 'Space', 'Tab']),
  choice('to', 'Join with', ['Newline', 'Comma', 'Semicolon', 'Pipe', 'Space', 'Tab', 'JSON array']),
  toggle('sort', 'Sort A-Z', false), toggle('dedupe', 'Remove duplicates', false), toggle('trim', 'Trim items and drop empties', true),
], ({ input, from, to, sort, dedupe, trim }) => {
  let items = input.split(DELIMS[from]);
  if (trim) items = items.map(x => x.trim()).filter(x => x !== '');
  if (dedupe) items = [...new Set(items)];
  if (sort) items = [...items].sort((a, b) => a.localeCompare(b));
  const out = to === 'JSON array' ? JSON.stringify(items, null, 2) : items.join(DELIM_OUT[to]);
  return { text: out, stats: { Items: items.length } };
});

// --- List compare ---
tools['list-compare'] = tool('Compare two lists: what is common, only in the first, or only in the second.', [
  text('first', 'First list (one item per line)', 'apples\nbread\nmilk'), text('second', 'Second list (one per line)', 'bread\ncheese\nmilk'),
], ({ first, second }) => {
  const parse = s => lines(s).map(x => x.trim()).filter(Boolean);
  const a = parse(first), b = parse(second);
  const setB = new Set(b), setA = new Set(a);
  const common = [...setA].filter(x => setB.has(x));
  const onlyA = [...setA].filter(x => !setB.has(x));
  const onlyB = [...setB].filter(x => !setA.has(x));
  const section = (title, items) => `${title} (${items.length}):\n${items.length ? items.join('\n') : '—'}`;
  const out = [section('Common to both', common), section('Only in first', onlyA), section('Only in second', onlyB)].join('\n\n');
  return { text: out, stats: { Common: common.length, 'Only in first': onlyA.length, 'Only in second': onlyB.length } };
});

// --- Numeronym generator ---
tools['numeronym-generator'] = tool('Turn words into numeronyms (internationalization becomes i18n).', [
  text('input', 'Text', 'internationalization accessibility kubernetes'),
], ({ input }) => {
  const out = input.replace(/[A-Za-z][A-Za-z0-9]*/g, word => word.length <= 2 ? word : word[0] + (word.length - 2) + word[word.length - 1]);
  return { text: out, stats: { Words: (input.match(/\S+/g) || []).length } };
});

// --- String obfuscator ---
tools['string-obfuscator'] = tool('Mask the middle of each line, keeping a few characters visible at both ends.', [
  text('input', 'Text (one item per line)', '4111-1111-1111-1111\njohn.doe@example.com'), number('keepFirst', 'Keep first characters', 0, { min: 0, max: 50 }),
  number('keepLast', 'Keep last characters', 4, { min: 0, max: 50 }), field('maskChar', 'Mask character', '*'),
], ({ input, keepFirst, keepLast, maskChar }) => {
  const mask = (maskChar || '*')[0];
  const out = lines(input).map(line => {
    const s = String(line);
    const head = s.slice(0, keepFirst), tail = keepLast ? s.slice(-keepLast) : '';
    const midLen = Math.max(0, s.length - head.length - tail.length);
    return head + mask.repeat(midLen) + tail;
  }).join('\n');
  return { text: out };
});

// --- String escape / unescape ---
function escapeString(s, format) {
  let out = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (format === 'Unicode' && cp > 127) out += cp > 0xffff ? `\\u{${cp.toString(16)}}` : `\\u${cp.toString(16).padStart(4, '0')}`;
    else if (format === 'Hex' && cp > 127) out += `\\x${cp.toString(16).padStart(2, '0')}`;
    else if (format === 'Octal' && cp > 127) out += `\\${cp.toString(8).padStart(3, '0')}`;
    else out += ch;
  }
  return format === 'JSON string' ? `"${out.replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029')}"` : out;
}
function unescapeString(s) {
  return s.replace(/\\u\{([0-9a-fA-F]+)\}|\\u([0-9a-fA-F]{4})|\\x([0-9a-fA-F]{2})|\\([0-7]{3})|\\(.)/g, (m, cp, u4, hex, oct, other) => {
    if (cp) return String.fromCodePoint(parseInt(cp, 16));
    if (u4) return String.fromCharCode(parseInt(u4, 16));
    if (hex) return String.fromCharCode(parseInt(hex, 16));
    if (oct) return String.fromCharCode(parseInt(oct, 8));
    return { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' }[other] ?? other;
  });
}
tools['string-escape'] = tool('Escape text into \\u, \\x, octal, or JSON-string form — or decode escapes back to text.', [
  text('input', 'Text', 'café\t"quoted"'), choice('mode', 'Direction', ['Escape', 'Unescape']), choice('format', 'Escape format', ['Unicode', 'Hex', 'Octal', 'JSON string']),
], ({ input, mode, format }) => {
  const out = mode === 'Escape' ? escapeString(input, format) : unescapeString(input);
  return { text: out, files: [download('escaped.txt', out + '\n', 'text/plain')] };
});

// --- Base64 file converter ---
tools['base64-file-converter'] = tool('Convert a file to Base64 text, or decode Base64 back to a file.', [
  choice('mode', 'Direction', ['File to Base64', 'Base64 to File']),
  text('input', 'Base64 (for decoding)', ''), files('', false, 'Choose a file (for encoding)'),
  field('fileName', 'Output file name (decoding)', 'decoded.bin'),
], async ({ mode, input, files: chosen, fileName }) => {
  if (mode === 'File to Base64') {
    if (!chosen?.length) throw new Error('Choose a file to encode.');
    const bytes = new Uint8Array(await chosen[0].arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const b64 = btoa(text);
    return { text: b64, files: [download((chosen[0].name || 'file') + '.base64.txt', b64, 'text/plain')], stats: { 'Input bytes': bytes.length, 'Base64 chars': b64.length } };
  }
  const trimmed = input.trim();
  if (!trimmed) throw new Error('Paste Base64 text to decode.');
  const bytes = fromBase64(trimmed);
  const name = (fileName || 'decoded.bin').trim() || 'decoded.bin';
  return { text: `${bytes.length} bytes decoded.`, files: [download(name, new Blob([bytes])), ], stats: { Bytes: bytes.length } };
});

// --- Phone formatter ---
const PHONE_COUNTRIES = [
  ['1', 'US / Canada', 10, 10], ['1242', 'Bahamas', 10, 10], ['44', 'United Kingdom', 10, 10], ['49', 'Germany', 10, 11],
  ['33', 'France', 9, 9], ['39', 'Italy', 9, 10], ['34', 'Spain', 9, 9], ['61', 'Australia', 9, 9], ['81', 'Japan', 10, 11],
  ['86', 'China', 11, 11], ['91', 'India', 10, 10], ['7', 'Russia / Kazakhstan', 10, 10], ['55', 'Brazil', 10, 11],
  ['52', 'Mexico', 10, 10], ['27', 'South Africa', 9, 9], ['20', 'Egypt', 10, 10], ['234', 'Nigeria', 10, 10],
  ['92', 'Pakistan', 10, 10], ['62', 'Indonesia', 10, 12], ['90', 'Türkiye', 10, 10], ['48', 'Poland', 9, 9],
  ['82', 'South Korea', 10, 11], ['65', 'Singapore', 8, 8], ['64', 'New Zealand', 8, 10], ['353', 'Ireland', 9, 9],
  ['47', 'Norway', 8, 8], ['45', 'Denmark', 8, 8], ['358', 'Finland', 9, 10], ['46', 'Sweden', 9, 9], ['41', 'Switzerland', 9, 9],
  ['43', 'Austria', 10, 10], ['32', 'Belgium', 9, 9], ['31', 'Netherlands', 9, 9], ['351', 'Portugal', 9, 9], ['30', 'Greece', 10, 10],
  ['420', 'Czechia', 9, 9], ['36', 'Hungary', 9, 9], ['40', 'Romania', 9, 9], ['380', 'Ukraine', 9, 9], ['972', 'Israel', 9, 9],
  ['966', 'Saudi Arabia', 9, 9], ['971', 'UAE', 9, 9], ['54', 'Argentina', 10, 10], ['56', 'Chile', 9, 9], ['57', 'Colombia', 10, 10],
  ['51', 'Peru', 9, 9], ['254', 'Kenya', 9, 9], ['255', 'Tanzania', 9, 9], ['216', 'Tunisia', 8, 8], ['212', 'Morocco', 9, 9],
];
tools['phone-formatter'] = tool('Parse and format phone numbers in E.164 and international styles.', [
  text('input', 'Phone number', '+44 20 7946 0018'), choice('defaultCountry', 'If no country code is given, treat as', PHONE_COUNTRIES.map(c => `${c[1]} (+${c[0]})`)),
], ({ input, defaultCountry }) => {
  let digits = String(input).replace(/[^\d+]/g, '');
  let dial = null, country = null;
  if (digits.startsWith('+') || digits.startsWith('00')) {
    const intl = digits.startsWith('00') ? digits.slice(2) : digits.slice(1);
    const match = [...PHONE_COUNTRIES].sort((a, b) => b[0].length - a[0].length).find(c => intl.startsWith(c[0]));
    if (!match) throw new Error('Unknown country dial code. Check the number and try again.');
    [dial, country] = [match[0], match];
    digits = intl.slice(dial.length);
  } else {
    const def = PHONE_COUNTRIES.find(c => `${c[1]} (+${c[0]})` === defaultCountry) || PHONE_COUNTRIES[0];
    dial = def[0]; country = def;
    digits = digits.startsWith('0') ? digits.slice(1) : digits;
  }
  const [, cname, minLen, maxLen] = country;
  const validLen = digits.length >= minLen && digits.length <= maxLen;
  const groups = [];
  for (let i = 0; i < digits.length; i += 3) groups.push(digits.slice(i, i + 3));
  const international = `+${dial} ${groups.join(' ')}`;
  const national = `0${digits}`;
  const e164 = `+${dial}${digits}`;
  return {
    text: `E.164: ${e164}\nInternational: ${international}\nNational: ${national}\nCountry: ${cname}\nLength check: ${validLen ? 'valid length' : `unexpected — expected ${minLen === maxLen ? maxLen : `${minLen}-${maxLen}`} national digits, got ${digits.length}`}`,
    stats: { Country: cname, E164: e164, Valid: validLen ? 'Yes' : 'Check length' },
  };
});

// --- Docker run to Compose converter ---
function tokenizeShell(s) {
  const tokens = [];
  let cur = '', quote = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === '\\' && quote === '"' && i + 1 < s.length) cur += s[++i];
      else cur += ch;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (/\s/.test(ch)) { if (cur) { tokens.push(cur); cur = ''; } }
    else cur += ch;
  }
  if (cur) tokens.push(cur);
  return tokens;
}
const yamlQuote = v => (/^[\w./-]+$/.test(v) && !/^(true|false|null|yes|no|on|off)$/i.test(v) && !/^\d+$/.test(v)) ? v : JSON.stringify(String(v));
tools['docker-compose-converter'] = tool('Convert a docker run command into a Docker Compose service.', [
  text('input', 'docker run command', 'docker run -d --name web -p 8080:80 -e NODE_ENV=production -v app-data:/data nginx:alpine'),
], ({ input }) => {
  let tokens = tokenizeShell(String(input).trim().replace(/\\\n/g, ' '));
  if (tokens[0] === 'docker') tokens = tokens.slice(1);
  if (tokens[0] === 'run') tokens = tokens.slice(1);
  const svc = { environment: [], ports: [], volumes: [], envFile: [], networks: [], labels: [], extra: [] };
  let name = '', image = '', command = [];
  const valueFlags = {
    '--name': v => { name = v; }, '-e': v => svc.environment.push(v), '--env': v => svc.environment.push(v),
    '--env-file': v => svc.envFile.push(v), '-p': v => svc.ports.push(v), '--publish': v => svc.ports.push(v),
    '-v': v => svc.volumes.push(v), '--volume': v => svc.volumes.push(v), '-w': v => { svc.workingDir = v; }, '--workdir': v => { svc.workingDir = v; },
    '-u': v => { svc.user = v; }, '--user': v => { svc.user = v; }, '--entrypoint': v => { svc.entrypoint = v; },
    '--restart': v => { svc.restart = v; }, '--network': v => svc.networks.push(v), '--net': v => svc.networks.push(v),
    '--hostname': v => { svc.hostname = v; }, '--dns': v => { (svc.dns ||= []).push(v); }, '-l': v => svc.labels.push(v), '--label': v => svc.labels.push(v),
    '--memory': v => { svc.memLimit = v; }, '--cpus': v => { svc.cpus = v; }, '--platform': v => { svc.platform = v; },
    '--add-host': v => { (svc.extraHosts ||= []).push(v); }, '--cap-add': v => { (svc.capAdd ||= []).push(v); },
  };
  const boolFlags = new Set(['-d', '--detach', '-i', '-t', '-it', '-ti', '--interactive', '--tty', '--rm', '--init', '--privileged']);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!image) {
      if (valueFlags[tok]) { if (i + 1 >= tokens.length) throw new Error(`Flag ${tok} needs a value.`); valueFlags[tok](tokens[++i]); continue; }
      if (tok.startsWith('--') && tok.includes('=')) {
        const [flag, val] = tok.split(/=(.*)/s).slice(0, 2);
        if (valueFlags[flag]) { valueFlags[flag](val); continue; }
      }
      if (boolFlags.has(tok)) continue;
      if (tok.startsWith('-')) { svc.extra.push(tok); continue; }
      image = tok;
      command = tokens.slice(i + 1);
      break;
    }
  }
  if (!image) throw new Error('No image found in the command. Paste a full docker run command.');
  if (svc.extra.length) command = [...svc.extra, ...command];
  const svcName = (name || image.split('/').pop().split(':')[0] || 'service').replace(/[^a-zA-Z0-9_-]/g, '-');
  const out = ['services:', `  ${svcName}:`, `    image: ${yamlQuote(image)}`];
  if (name) out.push(`    container_name: ${yamlQuote(name)}`);
  if (svc.restart) out.push(`    restart: ${yamlQuote(svc.restart)}`);
  const pushList = (key, values) => { if (values?.length) out.push(`    ${key}:`, ...values.map(v => `      - ${yamlQuote(v)}`)); };
  pushList('ports', svc.ports); pushList('environment', svc.environment); pushList('env_file', svc.envFile);
  pushList('volumes', svc.volumes); pushList('networks', svc.networks); pushList('labels', svc.labels);
  pushList('dns', svc.dns); pushList('extra_hosts', svc.extraHosts); pushList('cap_add', svc.capAdd);
  if (svc.workingDir) out.push(`    working_dir: ${yamlQuote(svc.workingDir)}`);
  if (svc.user) out.push(`    user: ${yamlQuote(svc.user)}`);
  if (svc.entrypoint) out.push(`    entrypoint: ${yamlQuote(svc.entrypoint)}`);
  if (svc.hostname) out.push(`    hostname: ${yamlQuote(svc.hostname)}`);
  if (svc.platform) out.push(`    platform: ${yamlQuote(svc.platform)}`);
  if (svc.memLimit) out.push(`    mem_limit: ${yamlQuote(svc.memLimit)}`);
  if (svc.cpus) out.push(`    cpus: ${yamlQuote(svc.cpus)}`);
  if (command.length) out.push(`    command: ${yamlQuote(command.join(' '))}`);
  const text = out.join('\n') + '\n';
  return { text, files: [download('docker-compose.yml', text, 'text/yaml')], stats: { Service: svcName, Image: image } };
});
tools['char-code-tool'] = tool('Convert text to character codes (decimal, hex, or binary), or codes back to text.', [
  text('input', 'Text or codes', 'Hello'), choice('mode', 'Mode', ['Text to Codes', 'Codes to Text']),
  choice('radix', 'Code base', ['Decimal', 'Hexadecimal', 'Binary']),
], ({ input, mode, radix }) => {
  const base = { Decimal: 10, Hexadecimal: 16, Binary: 2 }[radix];
  if (mode === 'Text to Codes') {
    const codes = [...String(input)].map(ch => ch.codePointAt(0));
    const format = code => base === 10 ? String(code) : base === 16 ? code.toString(16).toUpperCase() : code.toString(2);
    return { text: codes.map(format).join(' '), stats: { Characters: codes.length, Base: radix } };
  }
  const tokens = String(input).split(/[\s,]+/).filter(Boolean);
  if (!tokens.length) throw new Error('Enter at least one code.');
  const valid = base === 10 ? /^\d+$/ : base === 16 ? /^(0x)?[0-9a-f]+$/i : /^[01]+$/;
  const out = tokens.map(token => {
    if (!valid.test(token)) throw new Error(`“${token}” is not a valid ${radix.toLowerCase()} code.`);
    const code = Number.parseInt(token, base);
    if (code > 0x10ffff) throw new Error(`“${token}” is outside the Unicode range.`);
    return String.fromCodePoint(code);
  }).join('');
  return { text: out, stats: { Characters: [...out].length, Base: radix } };
});
tools['quoted-printable-codec'] = tool('Quoted-printable encode and decode (RFC 2045), with soft line breaks at 75 columns.', [
  text('input', 'Text', 'Café — déjà vu! Price = €5'), choice('mode', 'Mode', ['Encode', 'Decode']),
], ({ input, mode }) => {
  if (mode === 'Encode') {
    const bytes = utf8(String(input));
    let out = '';
    let column = 0;
    const emit = token => {
      if (column + token.length > 75) { out += '=\n'; column = 0; }
      out += token;
      column += token.length;
    };
    bytes.forEach((byte, index) => {
      const next = bytes[index + 1];
      if (byte === 61) emit('=3D');
      else if (byte >= 33 && byte <= 126) emit(String.fromCharCode(byte));
      else if (byte === 32 || byte === 9) {
        if (next === undefined || next === 10 || next === 13) emit(byte === 32 ? '=20' : '=09');
        else emit(String.fromCharCode(byte));
      } else if (byte === 10) { out += '\n'; column = 0; }
      else if (byte === 13) { /* encoded CRLF handled by LF */ }
      else emit(`=${byte.toString(16).toUpperCase().padStart(2, '0')}`);
    });
    return { text: out, stats: { Bytes: bytes.length, 'Encoded chars': out.length } };
  }
  const joined = String(input).replace(/=\r?\n/g, '');
  const bytes = [];
  const chars = [...joined];
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] === '=' && /^[0-9A-Fa-f]{2}$/.test((chars[i + 1] || '') + (chars[i + 2] || ''))) {
      bytes.push(Number.parseInt(chars[i + 1] + chars[i + 2], 16));
      i += 2;
    } else {
      bytes.push(...utf8(chars[i]));
    }
  }
  const decoded = new TextDecoder('utf-8').decode(new Uint8Array(bytes));
  return { text: decoded, stats: { Characters: [...decoded].length } };
});
