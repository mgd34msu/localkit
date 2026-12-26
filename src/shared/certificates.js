// Reads X.509 certificates and tells PEM, DER and PKCS#12 files apart by their contents. Works without a browser.
// Names, dates and key types come from the DER bytes themselves, so certificates with any kind of key
// can be read and keep their original bytes.
import { asHex, readBase64, toBase64 } from '../tools/schema.js';
import { formatIPv6 } from './readers.js';

/** Bytes as a PEM block with lines of 64 characters. */
export const toPem = (label, bytes) => `-----BEGIN ${label}-----\n${(toBase64(bytes).match(/.{1,64}/g) || []).join('\n')}\n-----END ${label}-----\n`;
/** Every PEM block in a text, as [{ label, pem }]. */
export function pemBlocks(value) {
  const ends = new Map(), blocks = [];
  for (const { 1: label, index } of value.matchAll(/-----END ([^-]+)(?=-----)/g)) { if (!ends.has(label)) ends.set(label, { places: [], next: 0 }); ends.get(label).places.push(index); }
  let last = 0;
  for (const { 0: head, 1: label, index } of value.matchAll(/-----BEGIN ([^-]+)(?=-----)/g)) {
    const list = ends.get(label);
    if (index < last || !list) continue;
    while (list.places[list.next] <= index + head.length + 5) list.next++;
    if (list.next === list.places.length) continue;
    last = list.places[list.next] + `-----END ${label}-----`.length;
    blocks.push({ label: label.trim(), pem: value.slice(index, last) });
  }
  return blocks;
}
/** The bytes inside a PEM block. */
export function pemBytes({ label, pem }) {
  if (/^(?:Proc-Type:.*ENCRYPTED|DEK-Info:)/m.test(pem)) throw new Error(`The block ${label} is locked with a passphrase in the PEM text itself, so it has no DER form. Unlock it first, for example with: openssl pkey -in key.pem -out unlocked.pem`);
  return readBase64(pem.replace(/-----[^-]+-----/g, '').replace(/^[\w-]+:.*$/gm, '').replace(/\s/g, ''), `The block ${label} is damaged: the lines between BEGIN and END are not complete Base64.`);
}

// --- DER ---
// One value: { tag, bytes (all of it), content (without tag and length) }.
function readDer(bytes, start = 0) {
  const cut = () => new Error('The data ends too early or is not DER.');
  if (start + 2 > bytes.length) throw cut();
  let from = start + 2, length = bytes[start + 1];
  if (length === 0x80) length = bytes.length - from; // No length given (BER). Good enough to recognise the file.
  else if (length > 0x80) {
    const count = length & 127;
    if (count > 4 || from + count > bytes.length) throw cut();
    for (length = 0; from < start + 2 + count; from++) length = length * 256 + bytes[from];
  }
  if (from + length > bytes.length) throw cut();
  return { tag: bytes[start], bytes: bytes.subarray(start, from + length), content: bytes.subarray(from, from + length) };
}
function parts({ content }) {
  const found = [];
  for (let at = 0; at < content.length;) { const part = readDer(content, at); found.push(part); at += part.bytes.length; }
  return found;
}
/** The values inside a DER value, each as { tag, bytes, content }. */
export const derParts = bytes => parts(readDer(bytes));
function readOid({ content }) {
  const numbers = [];
  let value = 0;
  for (const byte of content) { value = value * 128 + (byte & 127); if (byte < 128) { numbers.push(value); value = 0; } }
  const first = Math.min(2, Math.floor(numbers[0] / 40));
  return [first, numbers[0] - first * 40, ...numbers.slice(1)].join('.');
}
const INTEGER = 2, BITS = 3, OCTETS = 4, OID = 6, SEQUENCE = 0x30;

// The PEM label for DER bytes, 'PKCS12' for .p12 and .pfx files, '' for other DER data and null for anything else.
export function derLabel(bytes) {
  if (bytes[0] !== SEQUENCE) return null;
  try {
    const whole = readDer(bytes);
    if (whole.bytes.length !== bytes.length || !whole.content.length) return null;
    const fields = parts(whole), tags = fields.map(field => field.tag), inner = fields.map(field => field.tag === SEQUENCE ? parts(field) : []);
    const is = (...expected) => expected.length === tags.length && expected.every((tag, i) => tag === tags[i]);
    if (tags[0] === INTEGER && fields[0].content[0] === 3 && inner[1]?.[0]?.tag === OID && readOid(inner[1][0]).startsWith('1.2.840.113549.1.7.')) return 'PKCS12';
    if (tags[0] === OID && readOid(fields[0]).startsWith('1.2.840.113549.1.7.')) return 'PKCS7';
    if (is(SEQUENCE, SEQUENCE, BITS)) {
      const time = part => part?.tag === 0x17 || part?.tag === 0x18;
      if (inner[0][3]?.tag === 0xa0) return 'CERTIFICATE REQUEST';
      return time(inner[0][2]) || time(inner[0][3]) ? 'X509 CRL' : 'CERTIFICATE';
    }
    if (is(SEQUENCE, BITS)) return 'PUBLIC KEY';
    if (is(SEQUENCE, OCTETS)) return 'ENCRYPTED PRIVATE KEY';
    if (is(INTEGER, INTEGER)) return 'RSA PUBLIC KEY';
    if (tags[0] === INTEGER && tags[1] === SEQUENCE && tags[2] === OCTETS) return 'PRIVATE KEY';
    if (tags[0] === INTEGER && tags[1] === OCTETS) return 'EC PRIVATE KEY';
    if (tags.length === 9 && tags.every(tag => tag === INTEGER)) return 'RSA PRIVATE KEY';
    return '';
  } catch { return null; }
}
/** The text of a file, also when Windows saved it as UTF-16. */
const fileText = bytes => new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8').decode(bytes);
// DER data states its own length, so line breaks that a program added after it can be left out.
function withoutLineBreaks(bytes) {
  try { const value = readDer(bytes).bytes; return bytes.subarray(value.length).every(byte => byte === 10 || byte === 13) ? value : bytes; } catch { return bytes; }
}
/**
 * What a file holds: { label, bytes } for DER data that derLabel() knows, { text } for anything else, with isText false
 * if it has bytes that no text file contains. Stops at PKCS#12 files.
 */
export function readCertificateFile(contents, name) {
  const bytes = withoutLineBreaks(contents), label = derLabel(bytes);
  if (label === 'PKCS12') throw new Error(`${name} is a PKCS#12 file (.p12 or .pfx), which keeps certificates and keys behind a password. Convert it to PEM first, then open the new file: openssl pkcs12 -in file.p12 -out file.pem`);
  if (label !== null) return { label, bytes };
  const text = fileText(contents);
  return { text, isText: !/[\0-\x08\x0b\x0c\x0e-\x1f\x7f\ufffd]/.test(text) };
}

// --- Certificates ---
const names = {
  '2.5.4.3': 'CN', '2.5.4.4': 'surname', '2.5.4.5': 'serialNumber', '2.5.4.6': 'C', '2.5.4.7': 'L', '2.5.4.8': 'ST', '2.5.4.9': 'streetAddress', '2.5.4.10': 'O', '2.5.4.11': 'OU',
  '2.5.4.12': 'title', '2.5.4.13': 'description', '2.5.4.15': 'businessCategory', '2.5.4.17': 'postalCode', '2.5.4.42': 'givenName', '2.5.4.65': 'pseudonym', '2.5.4.97': 'organizationIdentifier',
  '1.2.840.113549.1.9.1': 'E', '0.9.2342.19200300.100.1.1': 'UID', '0.9.2342.19200300.100.1.25': 'DC',
  '1.3.6.1.4.1.311.60.2.1.1': 'jurisdictionL', '1.3.6.1.4.1.311.60.2.1.2': 'jurisdictionST', '1.3.6.1.4.1.311.60.2.1.3': 'jurisdictionC',
};
const keyTypes = {
  '1.2.840.113549.1.1.1': 'RSA', '1.2.840.113549.1.1.10': 'RSA-PSS', '1.2.840.10040.4.1': 'DSA', '1.3.101.112': 'Ed25519', '1.3.101.113': 'Ed448',
  '2.16.840.1.101.3.4.3.17': 'ML-DSA-44', '2.16.840.1.101.3.4.3.18': 'ML-DSA-65', '2.16.840.1.101.3.4.3.19': 'ML-DSA-87',
};
const curves = {
  '1.2.840.10045.3.1.7': 'P-256', '1.3.132.0.34': 'P-384', '1.3.132.0.35': 'P-521', '1.3.132.0.33': 'P-224', '1.3.132.0.10': 'secp256k1',
  '1.3.36.3.3.2.8.1.1.7': 'brainpoolP256r1', '1.3.36.3.3.2.8.1.1.11': 'brainpoolP384r1', '1.3.36.3.3.2.8.1.1.13': 'brainpoolP512r1',
};
function readString({ tag, content }) {
  if (tag === 30) return new TextDecoder('utf-16be').decode(content);
  if (tag === 28) return Array.from({ length: content.length >> 2 }, (_, i) => String.fromCodePoint(new DataView(content.buffer, content.byteOffset + i * 4, 4).getUint32(0))).join('');
  if (![12, 18, 19, 20, 22, 26, 27].includes(tag)) return '#' + asHex(content);
  // Some programs write UTF-8 or Latin-1 into the types that are meant for ASCII.
  try { return new TextDecoder('utf-8', { fatal: tag !== 12 }).decode(content); } catch { return new TextDecoder('latin1').decode(content); }
}
const readName = name => parts(name).flatMap(parts).map(attribute => { const [type, value] = parts(attribute), oid = readOid(type); return `${names[oid] || oid}=${readString(value)}`; }).join(', ');
function readTime({ tag, content }) {
  const text = String.fromCharCode(...content), match = (tag === 0x18 ? /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?(?:\.\d+)?(?:Z|([+-])(\d\d)(\d\d))?$/ : /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?(?:Z|([+-])(\d\d)(\d\d))$/).exec(text);
  if (!match) throw new Error('A date in the certificate cannot be read.');
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(part => Number(part || 0));
  const offset = match[7] ? (match[7] === '-' ? -1 : 1) * (Number(match[8]) * 60 + Number(match[9])) : 0;
  // Date.UTC() would read the years 0 to 99 as 1900 to 1999.
  const time = new Date(0);
  time.setUTCFullYear(tag === 0x18 ? year : year + (year < 50 ? 2000 : 1900), month - 1, day);
  time.setUTCHours(hour, minute - offset, second);
  return time;
}
function readAlternativeName({ tag, content }) {
  const type = tag & 31, text = () => new TextDecoder().decode(content);
  if (type === 2) return 'DNS:' + text();
  if (type === 7) return 'IP:' + (content.length === 4 ? content.join('.') : content.length === 16 ? formatIPv6(Array.from({ length: 8 }, (_, i) => content[i * 2] << 8 | content[i * 2 + 1])) : asHex(content));
  if (type === 4) return 'Directory name: ' + readName(readDer(content));
  if (type === 8) return 'ID: ' + readOid({ content });
  return type === 1 || type === 6 ? text() : 'Other name';
}
function readKey(info) {
  const [algorithm, key] = parts(info), [type, parameters] = parts(algorithm), oid = readOid(type);
  if (oid === '1.2.840.10045.2.1') return 'EC ' + (parameters?.tag === OID ? curves[readOid(parameters)] || readOid(parameters) : 'with its own curve');
  const kind = keyTypes[oid] || oid;
  if (!kind.startsWith('RSA')) return kind;
  const modulus = parts(readDer(key.content.subarray(1)))[0].content, first = modulus.findIndex(byte => byte);
  return `${kind} ${(modulus.length - first) * 8 - Math.clz32(modulus[first]) + 24} bit`;
}
/** A DER certificate as { der, subject, issuer, notBefore, notAfter, alternativeNames, isCa, key, keyId, issuerKeyId }. */
export function readCertificate(bytes) {
  if (bytes[0] !== SEQUENCE || bytes[1] === 0x80) throw new Error('This is not a certificate.');
  const whole = readDer(bytes); // OpenSSL's TRUSTED CERTIFICATE blocks continue after the certificate.
  const fields = parts(parts(whole)[0]);
  if (fields[0].tag === 0xa0) fields.shift(); // Version
  const [, , issuer, validity, subject, key] = fields;
  const [notBefore, notAfter] = parts(validity).map(readTime);
  const extensions = new Map((fields.find(field => field.tag === 0xa3) ? parts(parts(fields.find(field => field.tag === 0xa3))[0]) : []).map(extension => {
    const items = parts(extension);
    return [readOid(items[0]), items.at(-1).content];
  }));
  const extension = oid => extensions.has(oid) ? readDer(extensions.get(oid)) : null;
  const constraints = extension('2.5.29.19'), alternatives = extension('2.5.29.17'), own = extension('2.5.29.14'), signer = extension('2.5.29.35');
  return {
    der: whole.bytes, subject: readName(subject), issuer: readName(issuer), notBefore, notAfter, key: readKey(key),
    alternativeNames: alternatives ? parts(alternatives).map(readAlternativeName) : [],
    isCa: Boolean(constraints && parts(constraints)[0]?.tag === 1 && parts(constraints)[0].content[0]),
    keyId: own ? asHex(own.content) : '', issuerKeyId: signer ? asHex(parts(signer).find(part => part.tag === 0x80)?.content || []) : '',
  };
}

const sameName = value => value.normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
/**
 * Certificates in the order a server sends them: { chain: [site certificate, issuer, its issuer …], others, repeats }.
 * One that is there several times is kept once, `repeats` counts the rest.
 */
export function sortChain(all) {
  const certs = [...new Map(all.map(cert => [toBase64(cert.der), cert])).values()], repeats = all.length - certs.length;
  const bySubject = new Map();
  for (const cert of certs) { const name = sameName(cert.subject); if (bySubject.has(name)) bySubject.get(name).push(cert); else bySubject.set(name, [cert]); }
  const issuersOf = cert => (bySubject.get(sameName(cert.issuer)) || []).filter(issuer => !(issuer.keyId && cert.issuerKeyId && issuer.keyId !== cert.issuerKeyId));
  const issuers = new Map(certs.map(cert => [cert, issuersOf(cert)])), selfIssued = cert => issuers.get(cert).includes(cert);
  const used = new Set(certs.filter(cert => !selfIssued(cert)).flatMap(cert => issuers.get(cert)));
  const free = certs.filter(cert => !used.has(cert));
  let next = free.find(cert => !cert.isCa) || free[0] || certs[0];
  const chain = [], others = new Set(certs);
  while (next) {
    const last = next;
    chain.push(last);
    others.delete(last);
    next = selfIssued(last) ? null : issuers.get(last).find(cert => others.has(cert));
  }
  return { chain, others: [...others], repeats };
}
