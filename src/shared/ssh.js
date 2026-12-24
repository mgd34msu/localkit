// Reading ssh_config the way ssh does, and authorized_keys lines the way sshd does. No page access.
import { sshQuote, sshWholeLine } from './quote.js';

// --- ssh_config ---
// The arguments of a line: quotes keep spaces, and a # that starts an argument ends the line.
// null when a quote has no partner.
function sshArguments(text) {
  const words = [];
  for (let i = 0; i < text.length;) {
    if (/\s/.test(text[i])) { i++; continue; }
    if (text[i] === '#') break;
    let word = '', quote = '';
    for (; i < text.length && (quote || !/\s/.test(text[i])); i++) {
      const char = text[i], next = text[i + 1];
      if (char === '\\' && (next === '"' || next === "'" || next === '\\' || next === ' ' && !quote)) { word += next; i++; }
      else if (quote) { if (char === quote) quote = ''; else word += char; }
      else if (char === '"' || char === "'") quote = char;
      else word += char;
    }
    if (quote) return null;
    words.push(word);
  }
  return words;
}
// * stands for any text and ? for one character. Only the last * is ever tried again, so no pattern takes long.
function wildcard(pattern, text) {
  let p = 0, t = 0, star = -1, from = 0;
  while (t < text.length) {
    if (pattern[p] === '*') { star = p++; from = t; }
    else if (pattern[p] === '?' || pattern[p] === text[t]) { p++; t++; }
    else if (star >= 0) { p = star + 1; t = ++from; }
    else return false;
  }
  while (pattern[p] === '*') p++;
  return p === pattern.length;
}
// The comma-separated list of a Match line. A matching pattern with ! rules the whole list out.
function inList(text, list) {
  let found = false;
  for (const pattern of list.split(',')) {
    const not = pattern[0] === '!';
    if (!wildcard(not ? pattern.slice(1) : pattern, text)) continue;
    if (not) return false;
    found = true;
  }
  return found;
}

const several = new Set(['certificatefile', 'dynamicforward', 'identityfile', 'localforward', 'remoteforward', 'sendenv']);
const single = new Set(['addkeystoagent', 'certificatefile', 'compression', 'connecttimeout', 'controlmaster', 'controlpath', 'controlpersist', 'forwardagent', 'forwardx11', 'hostkeyalias', 'hostname', 'identitiesonly', 'identityfile', 'loglevel', 'port', 'preferredauthentications', 'serveralivecountmax', 'serveraliveinterval', 'stricthostkeychecking', 'tag', 'user']);

/**
 * The options that apply to a host, as { rows: [[name, value]], notes }. The first value of an option
 * wins. Match blocks are applied for all, final, canonical, host, originalhost, tagged and user; for conditions
 * such as exec or localuser their options are left out and named in the notes.
 */
export function resolveSshConfig(source, target) {
  const rows = [], set = new Map(), notes = new Set();
  const all = source.replace(/\r\n?/g, '\n').split('\n');
  const hostname = () => (set.get('hostname') ?? target).toLowerCase();
  let wantFinal = false, jumpless = false;
  const pass = final => {
    const host = final ? hostname() : target;
    let active = true;
    all.forEach((raw, index) => {
      const at = index + 1, line = raw.trim();
      if (!line || line.startsWith('#')) return;
      const [, quoted, bare, rest = ''] = /^(?:"([^"]*)"|([^\s="]+))(?:\s*=\s*|\s+)?([^]*)$/.exec(line) || [];
      const word = quoted ?? bare;
      if (!word) return;
      const key = word.toLowerCase();
      if (key === 'host') {
        const patterns = sshArguments(rest) || [];
        active = !patterns.some(pattern => pattern[0] === '!' && wildcard(pattern.slice(1), host)) && patterns.some(pattern => pattern[0] !== '!' && wildcard(pattern, host));
        return;
      }
      if (key === 'match') {
        const words = sshArguments(rest) || [], unknown = [];
        let holds = words.length > 0;
        for (let k = 0; k < words.length; k++) {
          const not = words[k][0] === '!', [name, ...given] = words[k].slice(not ? 1 : 0).split('=');
          const criterion = name.toLowerCase();
          if (criterion === 'final') wantFinal = true;
          let result;
          if (criterion === 'all') result = true;
          else if (criterion === 'final' || criterion === 'canonical') result = final;
          else {
            const list = given.length ? given.join('=') : words[++k] ?? '';
            if (criterion === 'host') result = inList(hostname(), list.toLowerCase());
            else if (criterion === 'originalhost') result = inList(target.toLowerCase(), list.toLowerCase());
            // Without a Tag only "" matches, not even *. A tag that is given with ssh -P is not known here.
            else if (criterion === 'tagged') result = set.get('tag') ? inList(set.get('tag'), list) : list === '';
            else if (criterion === 'user' && set.has('user')) result = inList(set.get('user'), list);
            else { unknown.push(criterion); continue; }
          }
          if (result === not) holds = false;
        }
        active = holds && !unknown.length;
        if (holds && unknown.length) notes.add(`The options of the Match block on line ${at} are left out, because it depends on ${unknown.join(' and ')}, which only your computer knows.`);
        return;
      }
      if (!active) return;
      if (key === 'include') { notes.add(`The Include line ${at} is not followed. Paste the included file here too if it sets options for this host.`); return; }
      let value = rest.trim();
      // ssh compares ProxyJump with "none" before it removes a comment, which starts at any #.
      const noJump = key === 'proxyjump' && value.toLowerCase() === 'none';
      if (sshWholeLine.has(key)) {
        if (key === 'proxyjump') value = value.split('#')[0].trimEnd();
        if (!value) { notes.add(`Line ${at}: ${word} has no value. ssh refuses this file.`); return; }
      } else {
        const args = sshArguments(value);
        if (!args) { notes.add(`Line ${at}: a quote is never closed. ssh refuses this file.`); return; }
        if (!args.length) { notes.add(`Line ${at}: ${word} has no value. ssh refuses this file.`); return; }
        if (args.length > 1 && single.has(key)) notes.add(`Line ${at}: ${word} has more than one value, which ssh refuses. Put quotes around a value with spaces.`);
        value = args.length === 1 ? args[0] : args.map(sshQuote).join(' ');
      }
      // In HostName, %h stands for the name that was typed.
      if (key === 'hostname') value = value.replace(/%([%h])/g, (part, char) => char === 'h' ? target : '%').toLowerCase();
      if (several.has(key)) { if (!rows.some(row => row[0] === key && row[1] === value)) rows.push([key, value]); return; }
      if (set.has(key)) return;
      // ProxyCommand and ProxyJump exclude each other: the one that comes first counts. "ProxyJump none"
      // names no jump host, so a ProxyCommand after it is still used.
      const other = key === 'proxycommand' ? 'proxyjump' : key === 'proxyjump' ? 'proxycommand' : '';
      if (set.has(other) && !(other === 'proxyjump' && jumpless)) {
        const why = other === 'proxyjump' && set.get(other).toLowerCase() === 'none' ? ' A comment after "ProxyJump none" stops it from meaning no jump host.' : '';
        notes.add(`Line ${at}: ssh ignores ${word}, because ${other === 'proxyjump' ? 'ProxyJump' : 'ProxyCommand'} comes first.${why}`);
        return;
      }
      if (noJump) jumpless = true;
      set.set(key, value);
      rows.push([key, value]);
    });
  };
  pass(false);
  if (wantFinal) {
    // The host name is settled after the first pass, so the second one cannot change it.
    if (!set.has('hostname')) set.set('hostname', target.toLowerCase());
    pass(true);
  }
  // "none" among key files only switches the default files off.
  const files = rows.filter(row => row[0] === 'identityfile');
  return { rows: files.length > 1 ? rows.filter(row => !(row[0] === 'identityfile' && row[1] === 'none')) : rows, notes: [...notes] };
}

// --- authorized_keys ---
// The fields of a key after its type: s for a length and that many bytes.
const layouts = { 'ssh-ed25519': 's', 'ssh-mldsa44-ed25519': 's', 'ssh-rsa': 'ss', 'ssh-dss': 'ssss', 'ecdsa-sha2-nistp256': 'ss', 'ecdsa-sha2-nistp384': 'ss', 'ecdsa-sha2-nistp521': 'ss', 'sk-ssh-ed25519@openssh.com': 'ss', 'sk-ecdsa-sha2-nistp256@openssh.com': 'sss' };
const points = { nistp256: 65, nistp384: 97, nistp521: 133 };

// Splits a key type into its plain form and whether it is a certificate.
function keyKind(type) {
  let plain = type.replace(/-cert-v01@openssh\.com$|-cert$/, '');
  const certificate = plain !== type;
  if (/^(?:sk|webauthn)-[^@]+$/.test(plain)) plain += '@openssh.com';
  return { plain: plain.replace(/^rsa-sha2-(?:256|512)$/, 'ssh-rsa').replace(/^webauthn-/, ''), certificate };
}

// Byte strings, each after its length.
function lengthPrefixed(parts) {
  const out = new Uint8Array(parts.reduce((size, part) => size + 4 + part.length, 0)), view = new DataView(out.buffer);
  let at = 0;
  for (const part of parts) { view.setUint32(at, part.length); out.set(part, at + 4); at += 4 + part.length; }
  return out;
}

// Reads the length-prefixed fields of the key data. Returns { problem } or { bits, key }, where `key` is what
// a fingerprint is taken of: the data itself, or for a certificate the public key that it holds.
function readKeyData(blob, type) {
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength), decoder = new TextDecoder();
  let at = 0;
  const cut = { problem: 'The key data is cut off. Copy the whole line again.' };
  const take = () => {
    if (at + 4 > blob.length) return null;
    const length = view.getUint32(at);
    if (length > blob.length - at - 4) return null;
    at += 4 + length;
    return blob.subarray(at - length, at);
  };
  const first = take();
  if (!first) return cut;
  const { plain, certificate } = keyKind(type), declared = decoder.decode(first);
  const expected = certificate ? plain.replace(/(@openssh\.com)?$/, plain === 'ssh-mldsa44-ed25519' ? '-cert' : '-cert-v01@openssh.com') : plain;
  if (declared !== expected) return { problem: `Key blob type "${declared.slice(0, 60)}" does not match the prefix.` };
  const layout = layouts[plain];
  if (!layout) return { problem: `Unknown key type ${type}. ssh may not accept it.` };
  if (certificate && !take()) return cut;
  const fields = [];
  for (let i = 0; i < layout.length; i++) { const field = take(); if (!field) return cut; fields.push(field); }
  if (certificate) {
    // Serial (8 bytes), type (4), id, principals, two times (8 each), options, extensions, reserved, signing key, signature.
    for (const size of [8, 4, 0, 0, 8, 8, 0, 0, 0, 0, 0]) {
      if (size) { if ((at += size) > blob.length) return cut; } else if (!take()) return cut;
    }
  }
  if (at !== blob.length) return { problem: 'The key data has more bytes than the key. It is damaged.' };
  const curve = /nistp\d+/.exec(plain)?.[0];
  if (curve && (decoder.decode(fields[0]) !== curve || fields[1].length !== points[curve])) return { problem: 'The key data does not hold a key of this curve. It is damaged.' };
  if (/ed25519(?:@|$)/.test(plain) && fields[0].length !== (plain === 'ssh-mldsa44-ed25519' ? 1344 : 32)) return { problem: 'The key does not have the right length. It is damaged.' };
  const key = certificate ? lengthPrefixed([new TextEncoder().encode(plain), ...fields]) : blob;
  if (plain !== 'ssh-rsa') return { key };
  const modulus = fields[1].subarray(fields[1].findIndex(byte => byte));
  return { key, bits: modulus[0] ? (modulus.length - 1) * 8 + modulus[0].toString(2).length : 0 };
}

const flagOptions = /^(?:cert-authority|restrict|(?:no-)?(?:agent-forwarding|port-forwarding|pty|touch-required|user-rc|verify-required|x11-forwarding))$/i;
const valueOptions = /^(?:command|environment|expiry-time|from|permitlisten|permitopen|principals|tunnel)$/i;
// A part of a line up to a space or, with `comma`, a comma that stands outside quotes.
const unquotedParts = (text, stop) => text.match(new RegExp(`(?:"(?:\\\\.|[^"\\\\])*"?|[^${stop}"])+`, 'g')) || [];

function optionProblems(options) {
  const problems = [];
  if (/^,|,,|,$/.test(options.replace(/"(?:\\.|[^"\\])*"/g, '""'))) problems.push('Options are separated by single commas, without spaces.');
  const list = unquotedParts(options, ',');
  if (list.some(option => /^principals=/i.test(option)) && !list.some(option => /^cert-authority$/i.test(option))) problems.push('principals= works only together with cert-authority, so sshd refuses this key.');
  for (const option of list) {
    const [name, ...rest] = option.split('='), value = rest.join('=');
    if (flagOptions.test(name)) { if (rest.length) problems.push(`Option ${name} takes no value.`); }
    else if (valueOptions.test(name)) { if (!/^"(?:\\.|[^"\\])*"$/.test(value)) problems.push(`The value of ${name} must be in double quotes.`); }
    else problems.push(`sshd does not know the option "${name.slice(0, 40)}", so it refuses this key.`);
  }
  return problems;
}

const looksLikeType = /^(?:ssh|ecdsa-sha2|sk|rsa-sha2|webauthn-sk)-[\w@.-]+$/;

/**
 * One line of authorized_keys as { type, data, blob, problems }. `blob` is null unless the data is a whole key.
 * It holds the bytes of the public key, also when the line has a certificate.
 */
export function readAuthorizedKey(line) {
  const text = line.trim(), [first = ''] = unquotedParts(text, ' \\t');
  const problems = [];
  let rest = text;
  if (!looksLikeType.test(first)) {
    problems.push(...optionProblems(first));
    rest = text.slice(first.length).trim();
  }
  const [type = '', data = ''] = rest.split(/\s+/);
  if (!looksLikeType.test(type)) return { type: '', data: '', blob: null, problems: [first.endsWith(',') ? 'Options are separated by commas without spaces.' : 'No key type found. A line is: options, key type, key data, comment.'] };
  let blob = null;
  if (!data) problems.push('The key data is missing.');
  else if (data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) problems.push('Key data is not valid base64. It may be cut off.');
  else {
    const { problem, bits, key } = readKeyData(Uint8Array.from(atob(data), char => char.charCodeAt(0)), type);
    if (problem) problems.push(problem);
    else blob = key;
    if (bits !== undefined && bits < 1024) problems.push(`This RSA key has ${bits} bits. sshd refuses keys under 1024 bits.`);
    else if (bits < 2048) problems.push(`This RSA key has ${bits} bits. Use 2048 or more.`);
    if (keyKind(type).certificate) problems.push('A certificate does not work here. List the key of the authority with the cert-authority option.');
  }
  if (type === 'ssh-dss') problems.push('DSA keys are obsolete and rejected by modern servers.');
  else if (keyKind(type).plain === 'ssh-rsa') problems.push('RSA keys depend on the negotiated signature algorithm; prefer Ed25519.');
  return { type, data, blob, problems };
}
