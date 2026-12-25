import { accessSync, chmodSync, chownSync, constants, createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { isIP } from 'node:net';
import { hostname, networkInterfaces } from 'node:os';
import { createSecureContext } from 'node:tls';
import { createHmac, createPrivateKey, randomBytes, randomInt, scrypt, timingSafeEqual, X509Certificate } from 'node:crypto';
import { dirname, extname, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream';
import { finished } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { brotliCompress, constants as zlib, gzip } from 'node:zlib';

const serverDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(serverDir, 'dist');
const startedAt = Date.now();
const stats = { requests: 0, bytes: 0, paths: new Map() };
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json',
};

// The program that reads what the server prints can end before it, as in `npm start | head`. LocalKit runs on without it.
for (const output of [process.stdout, process.stderr]) output.on('error', () => {});

// Settings, lowest to highest precedence:
// defaults < saved settings (localkit-server.json) < .env file < environment variables.
// An empty value counts as not set. A value that cannot be used ends the start with a message.
function stop(message) {
  console.error(`LocalKit did not start: ${message}`);
  process.exit(1);
}
function readIfPresent(path) {
  try { return readFileSync(path, 'utf8'); }
  catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) return '';
    return stop(`${path} cannot be read (${error.code}). Check its owner and permissions.`);
  }
}
function parseDotEnv(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/);
    if (!match) continue;
    // A comment starts at a # after a space. Inside quotes a # belongs to the value.
    const quoted = match[2].match(/^\s*(["'])(.*?)\1\s*(?:#[^]*)?$/);
    values[match[1]] = quoted ? quoted[2] : match[2].replace(/\s#[^]*$/, '').trim();
    if (match[1] === 'LOCALKIT_PASSWORD' && !quoted && /\S\s+#/.test(match[2])) console.error('.env: in LOCALKIT_PASSWORD, the text after " #" is a comment. Put the password in quotes if it belongs to it.');
  }
  return values;
}
const dotEnvFile = resolve(serverDir, '.env');
const dotEnv = parseDotEnv(readIfPresent(dotEnvFile));
const envValue = name => process.env[name] || dotEnv[name] || undefined;

// Settings changed in the app and uploaded certificates are kept in one folder. Files from before
// LOCALKIT_DATA was set, next to server.mjs, are still read until the folder has its own.
const dataDir = resolve(serverDir, envValue('LOCALKIT_DATA') || '.');
const configFile = resolve(dataDir, 'localkit-server.json');
try { mkdirSync(dataDir, { recursive: true }); } catch { /* canSave() tells Settings */ }
const tlsDir = resolve(dataDir, 'localkit-tls');
const pairIn = dir => [resolve(dir, 'cert.pem'), resolve(dir, 'key.pem')];
const [uploadedCert, uploadedKey] = pairIn(tlsDir);
const savedFile = [configFile, resolve(serverDir, 'localkit-server.json')].find(existsSync) || configFile;
const legacyBindFile = resolve(serverDir, 'localkit-bind.json');
function readSaved(path) {
  const text = readIfPresent(path);
  if (!text.trim()) return {};
  let value;
  try { value = JSON.parse(text); } catch { /* reported below */ }
  if (!value || typeof value !== 'object' || Array.isArray(value)) stop(`${path} is damaged. Repair it, or delete it to start with the default settings (this also removes a password set in Settings).`);
  return value;
}
let saved = readSaved(savedFile);
if (!saved.host) {
  const legacy = readSaved(legacyBindFile).host;
  if (['127.0.0.1', '0.0.0.0'].includes(legacy)) saved.host = legacy;
}

const isPort = value => Number.isInteger(value) && value >= 1 && value <= 65535;
const readers = {
  port: ['a whole number from 1 to 65535', value => isPort(Number(value)) && /^\d+$/.test(value) ? Number(value) : undefined],
  yesNo: ['1, true, yes or on, or 0, false, no or off', value => /^(1|true|yes|on)$/i.test(value) ? true : /^(0|false|no|off)$/i.test(value) ? false : undefined],
  host: ['an address such as 0.0.0.0 or 127.0.0.1', value => /^[^\s/]+$/.test(value) ? value === 'localhost' ? '127.0.0.1' : shortAddress(value.replace(/^\[(.*)\]$/, '$1')) : undefined],
};
// One spelling per IPv6 address, the one that browsers use.
function shortAddress(host) {
  try { return isIP(host) === 6 ? new URL(`http://[${host}]`).hostname.slice(1, -1) : host; } catch { return host; }
}
function setting(variable, savedKey, [expected, read]) {
  for (const [values, name, place] of [[process.env, variable, 'the environment'], [dotEnv, variable, dotEnvFile], [saved, savedKey, savedFile]]) {
    const raw = values[name];
    if (raw == null || raw === '') continue;
    const value = read(String(raw).trim());
    return value === undefined ? stop(`${name} must be ${expected}, but it is ${JSON.stringify(raw)} in ${place}.`) : value;
  }
  return undefined;
}
const inContainer = setting('LOCALKIT_CONTAINER', null, readers.yesNo) || false;
const allowCustomTools = setting('LOCALKIT_ALLOW_CUSTOM_TOOLS', null, readers.yesNo) || false;
const [certVariable, keyVariable] = ['TLS_CERT', 'TLS_KEY'].map(name => envValue(name) ? name : name + '_PATH');
const [envCert, envKey] = [envValue(certVariable), envValue(keyVariable)];
// What a start uses. After a change it tells what the next start will do.
function settingsAtStart() {
  const uploadedPair = [tlsDir, resolve(serverDir, 'localkit-tls')].map(pairIn).find(pair => pair.every(existsSync)) || (saved.tlsUploaded ? [uploadedCert, uploadedKey] : [null, null]);
  const [certPath, keyPath] = [envCert, envKey].map((path, i) => path ? resolve(serverDir, path) : uploadedPair[i]);
  return {
    host: setting('HOST', 'host', readers.host) || '0.0.0.0',
    httpPort: setting('PORT', 'httpPort', readers.port) || 8318,
    httpsPort: setting('HTTPS_PORT', 'httpsPort', readers.port) || 443,
    httpsEnabled: setting('HTTPS_ENABLED', envCert && envKey ? null : 'httpsEnabled', readers.yesNo) ?? Boolean(certPath || keyPath),
    certPath, keyPath,
  };
}
const state = {
  ...settingsAtStart(),
  httpsProblem: null, // why HTTPS is off although it is switched on
  passwordHash: null, passwordSource: null,
  httpServer: null, httpsServer: null,
};
const hosts = new Set(['127.0.0.1', '0.0.0.0', state.host]);

// Browsers of early 2024 apply frame-ancestors to the frames that a page fills itself as well. Vector Studio opens files in one.
const policy = [
  "default-src 'none'", `script-src 'self' 'wasm-unsafe-eval'${allowCustomTools ? " 'unsafe-eval'" : ''}`, "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:", "media-src 'self' blob: data:", "font-src 'self' blob: data:",
  "connect-src 'self' blob: data:", "worker-src 'self' blob:", "frame-src 'self' blob:", "manifest-src 'self'",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'", "object-src 'none'",
].join('; ');
// The page itself may contact only this server. Tools that contact other addresses do it in this worker.
const requestWorker = '/lan-request.js';
const requestWorkerPolicy = "default-src 'none'; script-src 'self'; connect-src http: https:";
// The playgrounds run typed web pages in this frame. It has no origin, so it reaches neither the page around it nor
// the browser's storage, and it may not contact any address, this server included.
const previewFrame = '/preview-frame.html';
const previewFramePolicy = [
  'sandbox allow-scripts allow-forms allow-modals', "default-src 'none'", "script-src 'unsafe-inline' 'unsafe-eval'", "style-src 'unsafe-inline'",
  'img-src data: blob:', 'font-src data:', 'media-src data: blob:', "connect-src 'none'",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'",
].join('; ');
// The policy above keeps a typed page from loading another address, but the browser would already have connected to it
// when the page opens one through eval() or in a frame of its own. An empty list of allowed connections stops that in
// Chromium. Browsers that do not know this header ignore it.
const previewFrameConnections = '()';

// Password. A check is slow on purpose, so two at most run at a time, outside the main thread.
// A password that was right is remembered, as a keyed hash, until the password changes.
const scryptAsync = promisify(scrypt);
const checks = { running: 0, waiting: [] };
async function slowly(work) {
  if (checks.running < 2) checks.running++;
  else await new Promise(done => checks.waiting.push(done));
  try { return await work(); }
  finally { if (checks.waiting.length) checks.waiting.shift()(); else checks.running--; }
}
function parseHash(stored) {
  const match = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$((?:[\da-f]{2})+)\$((?:[\da-f]{2}){16,})$/i.exec(stored);
  if (!match) return null;
  const [N, r, p] = match.slice(1, 4).map(Number);
  return { salt: Buffer.from(match[4], 'hex'), key: Buffer.from(match[5], 'hex'), options: { N, r, p, maxmem: 128 * r * (N + p + 8) } };
}
async function hashPassword(password) {
  const salt = randomBytes(16);
  const [N, r, p] = [16384, 8, 1];
  const key = await slowly(() => scryptAsync(password, salt, 64, { N, r, p, maxmem: 64 * 1024 * 1024 }));
  return `scrypt$${N}$${r}$${p}$${salt.toString('hex')}$${key.toString('hex')}`;
}
async function passwordMatches(password, stored) {
  const { salt, key, options } = parseHash(stored);
  return timingSafeEqual(await slowly(() => scryptAsync(password, salt, key.length, options)), key);
}
async function usableHash(stored, name, place) {
  const hint = `${name} in ${place} must look like scrypt$N$r$p$salt$hash, with salt and hash in hexadecimal`;
  if (!parseHash(String(stored))) stop(`${hint}. In compose.yaml, write $$ for every $.`);
  try { await passwordMatches('', stored); } catch (error) { stop(`${hint}. This one cannot be used: ${error.message}`); }
  return stored;
}
const [envPasswords, envPasswordPlace] = [[process.env, 'the environment'], [dotEnv, dotEnvFile]].find(([values]) => values.LOCALKIT_PASSWORD_HASH || values.LOCALKIT_PASSWORD) || [];
if (envPasswords) {
  state.passwordSource = 'env';
  state.passwordHash = envPasswords.LOCALKIT_PASSWORD_HASH
    ? await usableHash(envPasswords.LOCALKIT_PASSWORD_HASH, 'LOCALKIT_PASSWORD_HASH', envPasswordPlace)
    : await hashPassword(envPasswords.LOCALKIT_PASSWORD);
} else if (saved.passwordHash) {
  state.passwordSource = 'settings';
  state.passwordHash = await usableHash(saved.passwordHash, 'passwordHash', savedFile);
}
const rememberKey = randomBytes(32);
let remembered = new Map();
async function signedIn(request) {
  const encoded = /^Basic +(\S+)$/i.exec(request.headers.authorization || '')?.[1];
  const decoded = Buffer.from(encoded || '', 'base64').toString('utf8');
  const separator = decoded.indexOf(':');
  if (separator < 0) return false;
  const password = decoded.slice(separator + 1);
  const id = createHmac('sha256', rememberKey).update(password).digest('hex');
  const known = remembered;
  if (!known.has(id)) {
    if (checks.waiting.length >= 200) throw new Refusal(503, 'Too many sign-ins are being checked. Try again in a moment.');
    const check = passwordMatches(password, state.passwordHash);
    known.set(id, check);
    check.then(right => right || known.delete(id), () => known.delete(id));
  }
  // The password may have changed while this one was being checked.
  return await known.get(id) && known === remembered;
}

// Without a password, settings can be changed from this machine, or with a code that only the server log shows.
let setupCode = null;
const codeLetters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const plainCode = code => typeof code === 'string' ? code.toUpperCase().replace(/[^A-Z\d]/g, '') : '';
function newSetupCode() {
  setupCode = state.passwordHash ? null : Array.from({ length: 10 }, () => codeLetters[randomInt(codeLetters.length)]).join('').replace(/^.{5}/, '$&-');
  if (setupCode) console.log(`No server password is set. To change server settings from another device, enter this one-time setup code in Settings: ${setupCode}`);
}
const hostName = value => { try { return new URL('http://' + value).hostname.replace(/^\[(.*)\]$/, '$1'); } catch { return ''; } };
const plainAddress = address => String(address || '').replace(/^::ffff:(?=\d+\.)/i, '').replace(/%[^]*$/, '');
// Some systems do not let a program list them.
const ownAddresses = () => { try { return Object.values(networkInterfaces()).flat().map(item => plainAddress(item.address)); } catch { return []; } };
function fromThisMachine({ socket, headers }) {
  // Docker and proxies replace the visitor's address with their own.
  if (inContainer || ['forwarded', 'via', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip'].some(name => headers[name])) return false;
  // A connection from this machine to one of its network addresses comes from that same address.
  // A closed connection has no addresses any more.
  const address = plainAddress(socket.remoteAddress);
  if (socket.destroyed || !address) return false;
  if (!/^(127\.|::1$)/.test(address) && address !== plainAddress(socket.localAddress) && !ownAddresses().includes(address)) return false;
  // Any website can let its own name point to this machine, so accept only addresses and names of the machine.
  const name = hostName(headers.host), own = hostname().toLowerCase();
  return Boolean(isIP(name)) || /^(.+\.)?localhost$/.test(name) || name === own || name === own + '.local';
}
const needsSetupCode = request => !state.passwordHash && !fromThisMachine(request);

const loadBuildProfile = () => {
  const base = { profile: process.env.LOCALKIT_PROFILE || 'full', version: 'dev', removedEngines: [] };
  try { return { ...base, ...JSON.parse(readFileSync(resolve(root, 'build-profile.json'), 'utf8')) }; } catch { return base; }
};

class Refusal extends Error {
  constructor(status, message, details) { super(message); Object.assign(this, { status, details }); }
}
const json = (response, value, status = 200) => response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(value));

// Whatever goes wrong while a request is answered ends here, so that it never ends the process.
const handler = (request, response) => {
  response.on('error', () => response.destroy());
  answer(request, response).catch(error => {
    const expected = error instanceof Refusal;
    if (response.destroyed) return;
    if (!expected) console.error(`${request.method} ${request.url.slice(0, 200)} failed:`, error);
    if (response.headersSent) { response.destroy(); return; }
    json(response, { ok: false, error: expected ? error.message : 'The server could not answer this request. The reason is in its log.', ...error.details }, expected ? error.status : 500);
  }).catch(error => { console.error('Reply failed:', error.message); response.destroy(); });
};
async function answer(request, response) {
  response.setHeader('Content-Security-Policy', policy);
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  let pathname;
  try { pathname = decodeURIComponent(new URL(request.url, 'http://localkit.local').pathname); } catch { /* reported below */ }
  if (!pathname || pathname.includes('\0')) {
    response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('LocalKit cannot read this address. Check it for stray characters.');
    return;
  }
  if (state.passwordHash && pathname !== '/healthz' && !await signedIn(request)) {
    response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="LocalKit", charset="UTF-8"', 'Content-Type': 'text/plain; charset=utf-8' }).end('LocalKit requires a password.');
    return;
  }
  if (pathname === '/api/bind' || pathname === '/api/server') {
    if (request.method !== 'POST') { response.writeHead(405, { Allow: 'POST' }).end(); return; }
    await answerSettings(request, response, pathname);
    return;
  }
  if (pathname === '/share' && request.method === 'POST') {
    // The service worker takes what other apps share. Without it, the page opens and asks to share again.
    request.resume();
    await finished(request, { writable: false });
    response.writeHead(303, { Location: '/?shared' }).end();
    return;
  }
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  if (pathname === '/healthz') {
    const bp = loadBuildProfile();
    json(response, { ok: true, version: bp.version, appVersion: bp.appVersion || 'dev', profile: bp.profile, host: state.host, port: state.httpPort, httpsPort: state.httpsPort, httpsEnabled: state.httpsEnabled, hasPassword: Boolean(state.passwordHash), uptimeSec: Math.floor((Date.now() - startedAt) / 1000) });
    return;
  }
  if (pathname === '/api/stats') {
    const bp = loadBuildProfile();
    json(response, {
      version: bp.version, appVersion: bp.appVersion || 'dev', profile: bp.profile, removedEngines: bp.removedEngines || [], host: state.host, port: state.httpPort,
      httpsPort: state.httpsPort, httpsEnabled: state.httpsEnabled, httpsProblem: state.httpsProblem, tlsHasCert: Boolean(state.certPath && state.keyPath),
      hasPassword: Boolean(state.passwordHash), passwordSource: state.passwordSource,
      hosts: [...hosts], container: inContainer, canSave: canSave(), needsSetupCode: needsSetupCode(request),
      startedAt: new Date(startedAt).toISOString(), uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      requests: stats.requests, bytesServed: stats.bytes, topPaths: [...stats.paths].sort((a, b) => b[1] - a[1]).slice(0, 10),
    });
    return;
  }
  await answerFile(request, response, pathname);
}
async function answerFile(request, response, pathname) {
  stats.requests++;
  const filename = resolve(root, pathname === '/' ? './index.html' : '.' + pathname);
  const details = filename.startsWith(root + sep) && await stat(filename).catch(() => null);
  if (!details || !details.isFile()) { response.writeHead(404).end(); return; }
  // One name per file, however the address was written.
  const name = pathname === '/' ? '/' : '/' + relative(root, filename).split(sep).join('/');
  stats.paths.set(name, (stats.paths.get(name) || 0) + 1);
  if (name === requestWorker) response.setHeader('Content-Security-Policy', requestWorkerPolicy);
  if (name === previewFrame) {
    response.setHeader('Content-Security-Policy', previewFramePolicy);
    response.setHeader('Connection-Allowlist', previewFrameConnections);
  }
  if (filename === startPage) prepareStartPage(details);
  const hasForms = canCompress(filename, details);
  const codings = hasForms ? codingsFor(request) : [];
  if (hasForms) response.setHeader('Vary', 'Accept-Encoding');
  const modified = Math.floor(details.mtimeMs / 1000) * 1000;
  // Every form of a file has a tag of its own. A browser may keep any form that it can read.
  const tagOf = coding => `"${versionOf(details)}${coding ? '-' + coding : ''}"`;
  const known = request.headers['if-none-match']?.split(',').map(value => value.trim().replace(/^W\//, ''));
  let tag = known && [undefined, ...codings].map(tagOf).find(value => known.includes(value));
  let unchanged = Boolean(tag);
  let body = null;
  if (!unchanged) {
    if (codings.length) body = await compressedCopy(filename, details, codings[0]);
    if (response.destroyed) return;
    tag = tagOf(body && codings[0]);
    unchanged = known ? known.includes('*') : modified <= Date.parse(request.headers['if-modified-since']);
  }
  response.setHeader('ETag', tag);
  response.setHeader('Last-Modified', new Date(modified).toUTCString());
  response.setHeader('Cache-Control', name.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
  if (unchanged) { response.writeHead(304).end(); return; }
  if (body) response.setHeader('Content-Encoding', codings[0]);
  response.writeHead(200, { 'Content-Type': types[extname(filename)] || 'application/octet-stream', 'Content-Length': body ? body.length : details.size });
  if (request.method === 'HEAD') { response.end(); return; }
  // pipeline() closes the file when the visitor cancels the download.
  if (body) {
    let sent = 0;
    const parts = function* () {
      for (; sent < body.length; sent += 65536) yield body.subarray(sent, sent + 65536);
    };
    pipeline(parts, response, () => { stats.bytes += Math.min(sent, body.length); });
    return;
  }
  const file = createReadStream(filename);
  pipeline(file, response, () => { stats.bytes += file.bytesRead; });
}

// Text and WebAssembly files are sent compressed to browsers that allow it. Browsers offer Brotli on localhost and
// HTTPS only, so other devices on the network usually get gzip. The first visitor to ask for a file waits until it is
// compressed. On a Raspberry Pi, the quick levels take about as long as sending the file at 100 Mbit/s. Larger files,
// the biggest engines, would keep the visitor waiting for seconds and fill the memory: they are sent as they are.
const compressible = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.webmanifest', '.txt', '.wasm']);
const canCompress = (filename, { size }) => compressible.has(extname(filename)) && size >= 1024 && size <= 8e6;
const versionOf = ({ size, mtimeMs }) => `${size.toString(16)}-${Math.floor(mtimeMs).toString(16)}`;
const [toBrotli, toGzip] = [promisify(brotliCompress), promisify(gzip)];
const compress = {
  br: (contents, thorough) => toBrotli(contents, { params: { [zlib.BROTLI_PARAM_QUALITY]: thorough ? 7 : 2, [zlib.BROTLI_PARAM_SIZE_HINT]: contents.length } }),
  gzip: (contents, thorough) => toGzip(contents, { level: thorough ? 9 : 1 }),
};
// What the browser accepts, best first. The header looks like "gzip, br;q=0.5, *;q=0".
function codingsFor({ headers }) {
  const weights = new Map((headers['accept-encoding'] || '').toLowerCase().split(',').map(entry => {
    const [coding, ...parameters] = entry.split(';').map(part => part.trim());
    const weight = parameters.find(part => part.startsWith('q='));
    return [coding, weight ? Number(weight.slice(2)) : 1];
  }));
  const weightOf = coding => weights.get(coding) ?? weights.get('*') ?? 0;
  return Object.keys(compress)
    .filter(coding => weightOf(coding) > 0 && weightOf(coding) >= (weights.get('identity') ?? 0))
    .sort((a, b) => weightOf(b) - weightOf(a));
}
// The compressed copies, the one used last at the end. Together they take no more memory than the limit.
// Those of the start page stay when others have to make room.
const copies = new Map();
const copiesLimit = 32 * 1024 * 1024;
let copiesSize = 0;
function forget(key) {
  copiesSize -= copies.get(key)?.size || 0;
  copies.delete(key);
}
// Resolves to null when the file is not smaller compressed or cannot be read.
function compressedCopy(filename, details, coding, thorough = false) {
  const key = `${coding} ${filename}`;
  let copy = copies.get(key);
  if (copy?.version === versionOf(details) && copy.thorough >= thorough) copies.delete(key);
  else {
    forget(key);
    copy = { version: versionOf(details), size: 0, thorough };
    copy.body = makeCopy(filename, details, coding, thorough).then(body => {
      if (copies.get(key) !== copy) return body;
      copy.size = body?.length || 0;
      copiesSize += copy.size;
      for (const [other, { size, thorough }] of copies) {
        if (copiesSize <= copiesLimit) break;
        if (size && !thorough) forget(other);
      }
      return body;
    }).catch(() => {
      if (copies.get(key) === copy) forget(key);
      return null;
    });
  }
  copies.set(key, copy);
  return copy.body;
}
async function makeCopy(filename, details, coding, thorough) {
  const contents = await readFile(filename);
  if (contents.length !== details.size) throw new Error('The file was replaced meanwhile.');
  const body = await compress[coding](contents, thorough);
  return body.length < contents.length ? body : null;
}
// Everybody loads the start page and the files that it names. They are compressed well when the server starts, and
// again after a new build, before most visitors come.
const startPage = resolve(root, 'index.html');
let preparedVersion;
async function prepareStartPage(details) {
  if (versionOf(details) === preparedVersion) return;
  preparedVersion = versionOf(details);
  // The copies of an earlier build may go.
  for (const copy of copies.values()) copy.thorough = false;
  const page = await readFile(startPage, 'utf8').catch(() => '');
  for (const coding of ['gzip', 'br']) {
    for (const name of new Set(['/index.html', ...page.match(/\/assets\/[\w.@~-]+/g) || []])) {
      const filename = resolve(root, '.' + name);
      const found = await stat(filename).catch(() => null);
      if (found && canCompress(filename, found)) await compressedCopy(filename, found, coding, true);
    }
  }
}

// A page on another site or port can make the browser send a request here, with the saved password.
// It cannot send JSON without asking first, and the browser names the page it comes from.
function fromOwnPage({ headers }) {
  if (headers['sec-fetch-site']) return headers['sec-fetch-site'] === 'same-origin';
  if (!headers.origin) return true;
  try {
    const page = new URL(headers.origin);
    return [headers.host, headers['x-forwarded-host']].some(host => host && new URL(`${page.protocol}//${host}`).host === page.host);
  } catch { return false; }
}
async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= 512 * 1024) chunks.push(chunk);
  }
  if (size > 512 * 1024) throw new Refusal(413, 'These settings are too large. Certificate and key may have 512 KB together.');
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { /* reported below */ }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Refusal(400, 'Expected a JSON object.');
  return value;
}
let lastChange = Promise.resolve();
async function answerSettings(request, response, pathname) {
  if (!fromOwnPage(request)) throw new Refusal(403, "Settings can be changed only from LocalKit's own page. Behind a proxy, let it pass on the original Host header.");
  if (!/^application\/json\s*(;|$)/i.test(request.headers['content-type'] || '')) throw new Refusal(415, 'Send settings as JSON (Content-Type: application/json).');
  const payload = await readJson(request);
  if (pathname === '/api/bind' && payload.host === undefined) throw new Refusal(400, 'Host must be 127.0.0.1 or 0.0.0.0.');
  // One change at a time.
  const change = lastChange.then(() => changeSettings(pathname === '/api/bind' ? { host: payload.host, setupCode: payload.setupCode } : payload, request));
  lastChange = change.catch(() => {});
  const { moved, ...reply } = await change;
  // The old address accepts no new connections any more. This one stays open until the reply is out.
  if (moved) response.setHeader('Connection', 'close');
  json(response, reply);
}

// The variables that decide at the next start, whatever is saved.
const variables = {
  host: ['HOST'], httpPort: ['PORT'], httpsPort: ['HTTPS_PORT'],
  httpsEnabled: envCert && envKey && !envValue('HTTPS_ENABLED') ? [certVariable, keyVariable] : ['HTTPS_ENABLED'],
  certPath: [certVariable], keyPath: [keyVariable],
};
const fromEnvironment = key => variables[key].some(envValue);
function checkSettings(payload) {
  const refuse = message => { throw new Refusal(400, message); };
  const next = {};
  if (payload.host !== undefined) {
    next.host = payload.host === 'localhost' ? '127.0.0.1' : payload.host;
    if (!hosts.has(next.host)) refuse(`Host must be ${[...hosts].join(' or ')}.`);
  }
  for (const [key, label] of [['httpPort', 'HTTP'], ['httpsPort', 'HTTPS']]) {
    if (payload[key] === undefined) continue;
    if (!isPort(payload[key])) refuse(`The ${label} port must be a whole number from 1 to 65535.`);
    next[key] = payload[key];
  }
  if (payload.httpsEnabled !== undefined) {
    if (typeof payload.httpsEnabled !== 'boolean') refuse('httpsEnabled must be true or false.');
    next.httpsEnabled = payload.httpsEnabled;
  }
  if (inContainer) {
    if (next.host === '127.0.0.1' && state.host !== next.host) refuse('In a container, 127.0.0.1 cannot be reached from outside, not even from this machine. Set LOCALKIT_BIND=127.0.0.1 for docker compose instead.');
    if ((next.httpPort ?? state.httpPort) !== state.httpPort) refuse(`In a container, LocalKit must stay on port ${state.httpPort}, because Docker forwards to it. Set LOCALKIT_PORT for docker compose instead.`);
  }
  const { httpPort, httpsPort, httpsEnabled } = { ...state, ...next };
  if (httpsEnabled && httpPort === httpsPort) refuse('HTTP and HTTPS ports must be different.');
  if (payload.certText !== undefined || payload.keyText !== undefined) {
    if (!payload.certText || !payload.keyText) refuse('Upload both the certificate and the key, or neither.');
    if (typeof payload.certText !== 'string' || typeof payload.keyText !== 'string') refuse('Certificate and key must be text.');
    const problem = pairProblem(payload.certText, payload.keyText);
    if (problem) refuse(`${problem} Nothing was changed.`);
    next.credentials = { cert: payload.certText, key: payload.keyText };
  }
  if (httpsEnabled && !next.credentials && !(state.certPath && state.keyPath)) refuse('HTTPS needs a certificate and key. Upload them in Settings or set TLS_CERT and TLS_KEY.');
  if (payload.clearPassword !== undefined && typeof payload.clearPassword !== 'boolean') refuse('clearPassword must be true or false.');
  if (payload.password !== undefined || payload.clearPassword) {
    if (state.passwordSource === 'env') refuse('The password is set by LOCALKIT_PASSWORD or LOCALKIT_PASSWORD_HASH and cannot be changed in Settings.');
    if (payload.password !== undefined && payload.clearPassword) refuse('Send either a new password or clearPassword.');
    if (payload.password !== undefined && (typeof payload.password !== 'string' || payload.password.length < 8)) refuse('Password must be at least 8 characters.');
    next.password = payload.clearPassword ? null : payload.password;
  }
  return next;
}
async function changeSettings(payload, request) {
  // Checked here and not earlier: the change before this one may have set a password or used up the code.
  if (state.passwordHash && !await signedIn(request)) throw new Refusal(401, 'LocalKit requires a password.');
  const byCode = needsSetupCode(request);
  if (byCode && (!setupCode || plainCode(payload.setupCode) !== plainCode(setupCode))) {
    throw new Refusal(403, payload.setupCode
      ? 'This setup code is wrong or was already used. The server log shows the current one.'
      : 'Enter the setup code first. The server shows it in its log when it starts; in Docker, run "docker compose logs". Reload this page if Settings has no field for it.', { needsSetupCode: true });
  }
  const { credentials, password, ...addresses } = checkSettings(payload);
  const passwordHash = password ? await hashPassword(password) : null;
  const undoCertificate = credentials && storeCertificate(credentials);
  let moved;
  try { moved = await moveListeners({ ...state, ...addresses }, credentials); }
  catch (error) { undoCertificate?.(); throw error; }

  // Values that the environment supplied are not saved, only those that were changed.
  const changes = Object.fromEntries(Object.entries(addresses).filter(([key, value]) => value !== state[key] || !fromEnvironment(key)));
  Object.assign(state, addresses);
  if (credentials) {
    Object.assign(state, { certPath: uploadedCert, keyPath: uploadedKey });
    changes.tlsUploaded = true;
    // Without this, the next start would turn HTTPS on because there is a certificate.
    if (saved.httpsEnabled === undefined || !envValue('HTTPS_ENABLED')) changes.httpsEnabled = state.httpsEnabled;
  }
  if (password !== undefined) {
    Object.assign(state, { passwordHash, passwordSource: password ? 'settings' : null });
    changes.passwordHash = passwordHash || undefined;
    remembered = new Map();
  }
  const isSaved = save(changes);
  const next = settingsAtStart();
  const touched = [...Object.keys(addresses), ...(credentials ? ['httpsEnabled', 'certPath', 'keyPath'] : [])];
  const overridden = [...new Set(touched.filter(key => next[key] !== state[key]).flatMap(key => variables[key]))];
  if (state.httpsEnabled || !next.httpsEnabled) state.httpsProblem = null;
  // The reason may be gone with the new port, address or certificate.
  else if (state.httpsProblem && ['host', 'httpsPort', 'certPath'].some(key => touched.includes(key))) state.httpsProblem = 'Apply the settings again to start it.';
  if (byCode || password !== undefined) newSetupCode();
  if (moved) console.log(`LocalKit listening on ${listening()}`);
  return {
    ok: true, saved: isSaved, overridden, moved,
    host: state.host, port: state.httpPort, httpPort: state.httpPort, httpsPort: state.httpsPort, httpsEnabled: state.httpsEnabled, httpsProblem: state.httpsProblem,
    tlsHasCert: Boolean(state.certPath && state.keyPath), hasPassword: Boolean(state.passwordHash), passwordSource: state.passwordSource,
    ...(setupCode && (byCode || password === null) ? { setupCode } : {}),
  };
}

const canWrite = path => { try { accessSync(path, constants.W_OK); return true; } catch { return false; } };
const permissions = (path, otherwise) => existsSync(path) ? statSync(path).mode & 0o777 : otherwise;
// A link stays a link, and the file it points to is written.
const behindLink = path => lstatSync(path, { throwIfNoEntry: false }) ? realpathSync(path) : path;
// Writes a new file first and then puts it in place, so that an interrupted write leaves the old one.
// A file that is already there keeps its permissions and owner; `mode` is for a new one.
function replaceFile(path, contents, mode) {
  let temporary;
  try {
    const target = behindLink(path);
    const old = statSync(target, { throwIfNoEntry: false });
    temporary = target + '.new';
    rmSync(temporary, { force: true });
    writeFileSync(temporary, contents, { mode: old ? old.mode & 0o777 : mode });
    if (old) {
      try { chownSync(temporary, old.uid, old.gid); }
      catch (error) { if (canWrite(target)) throw error; }
      chmodSync(temporary, old.mode & 0o777);
    }
    renameSync(temporary, target);
  } catch {
    // The file itself can be writable although its folder is closed (such as a single mounted file),
    // it belongs to another user, or it is a link to a file that does not exist yet.
    try { if (temporary) rmSync(temporary, { force: true }); } catch { /* it was never written */ }
    writeFileSync(path, contents, { mode });
  }
}
function canSave() {
  try { const target = behindLink(configFile); return canWrite(target) || canWrite(dirname(target)); }
  catch { return canWrite(dataDir); }
}
function save(changes) {
  saved = { ...saved, ...changes };
  try {
    // The file can hold the password hash, so a new one is only for the account that runs LocalKit.
    replaceFile(configFile, JSON.stringify(saved, null, 2), permissions(savedFile, 0o600));
    return true;
  } catch (error) {
    console.error(`Server settings could not be saved and last only until LocalKit stops: ${configFile}: ${error.message}`);
    return false;
  }
}
// Returns a function that brings the previous certificate back.
function storeCertificate({ cert, key }) {
  const files = [[uploadedCert, cert, 0o644], [uploadedKey, key, 0o600]];
  const before = [];
  const undo = () => before.forEach((contents, i) => {
    try { if (contents) replaceFile(files[i][0], contents, files[i][2]); else if (existsSync(files[i][0])) rmSync(behindLink(files[i][0])); }
    catch (error) { console.error(`${files[i][0]} could not be restored: ${error.message}`); }
  });
  try {
    mkdirSync(tlsDir, { recursive: true });
    for (const [path, contents, mode] of files) {
      before.push(existsSync(path) ? readFileSync(path) : null);
      replaceFile(path, contents, mode);
    }
  } catch (error) {
    undo();
    console.error(`The certificate could not be saved: ${error.message}`);
    throw new Refusal(500, `The certificate and key could not be saved in ${tlsDir} (${error.code}). ${inContainer ? `Mount a writable volume at ${dataDir}` : 'Make this folder writable for the server'} and try again. Nothing was changed.`);
  }
  return undo;
}

function pairProblem(cert, key) {
  const apart = `Certificate and key do not belong together.${cert.match(/-----BEGIN [A-Z\d ]*CERTIFICATE-----/g)?.length > 1 ? ' In a file with several certificates, the one of this server must come first.' : ''}`;
  try {
    createSecureContext({ cert, key });
    // It compares certificate and key only when both are of the same type, such as RSA.
    return new X509Certificate(cert).checkPrivateKey(createPrivateKey(key)) ? null : apart;
  } catch (error) {
    if (!/-----BEGIN (X509 |TRUSTED )?CERTIFICATE-----/.test(cert)) return 'The certificate is not a PEM file: it has no BEGIN CERTIFICATE line. Convert a binary file with "openssl x509 -inform der -in cert.cer -out cert.pem".';
    if (/-----BEGIN ENCRYPTED PRIVATE KEY-----|^Proc-Type:.*ENCRYPTED/m.test(key)) return 'The key is protected by a passphrase, which the server cannot enter. Write a copy without one with "openssl pkey -in key.pem -out plain-key.pem".';
    if (!/-----BEGIN ([A-Z]+ )?PRIVATE KEY-----/.test(key)) return 'The key is not a PEM file: it has no BEGIN PRIVATE KEY line. Convert a binary file with "openssl pkey -inform der -in key.der -out key.pem".';
    return /MISMATCH/.test(error.code) ? apart : `Certificate or key cannot be read (${error.reason || error.message}).`;
  }
}
function readCredentials() {
  for (const [path, kind, variable] of [[state.certPath, 'certificate', 'TLS_CERT'], [state.keyPath, 'key', 'TLS_KEY']]) {
    if (!path || !existsSync(path)) throw new Refusal(400, `The TLS ${kind} file${path ? ' ' + path : ''} is missing. Upload a ${kind} or set ${variable}.`);
  }
  const [cert, key] = [state.certPath, state.keyPath].map(path => readFileSync(path, 'utf8'));
  const problem = pairProblem(cert, key);
  if (problem) throw new Refusal(400, problem);
  return { cert, key };
}

const urlHost = host => isIP(host) === 6 ? `[${host}]` : host;
const listening = () => `http://${urlHost(state.host)}:${state.httpPort}${state.httpsServer ? ` and https://${urlHost(state.host)}:${state.httpsPort}` : ''}`;
const listenProblem = (error, port, host) => ({
  EACCES: `Port ${port} needs elevated permission. Use a port above 1024, or run the server with permission to bind low ports.`,
  EADDRINUSE: `Port ${port} on ${host} is already in use.`,
  EADDRNOTAVAIL: `${host} is not an address of this machine.`,
  ENOTFOUND: `${host} is not an address of this machine.`,
})[error.code] || error.message;
const listen = (server, port, host) => new Promise((done, fail) => {
  server.removeAllListeners('error');
  server.once('error', error => fail(new Refusal(400, listenProblem(error, port, host))));
  server.listen(port, host, () => {
    server.removeAllListeners('error');
    server.on('error', error => console.error('Connection could not be accepted:', error.message));
    done(server);
  });
});
// Stops the listeners that change and opens them at the new addresses. Requests that are already
// open, such as the one that asks for the change, continue. Returns whether an address changed.
async function moveListeners(next, credentials) {
  const { httpServer, httpsServer } = state;
  const moveHttp = next.host !== state.host || next.httpPort !== state.httpPort;
  const moveHttps = next.httpsEnabled ? !httpsServer || Boolean(credentials) || next.host !== state.host || next.httpsPort !== state.httpsPort : Boolean(httpsServer);
  if (!moveHttp && !moveHttps) return false;
  const newHttp = moveHttp && createHttpServer(handler);
  const newHttps = moveHttps && next.httpsEnabled && createHttpsServer(credentials || readCredentials(), handler);
  const closing = [moveHttp && httpServer, moveHttps && httpsServer].filter(Boolean);
  for (const server of closing) server.close();
  try {
    if (newHttp) await listen(newHttp, next.httpPort, next.host);
    if (newHttps) await listen(newHttps, next.httpsPort, next.host);
  } catch (error) {
    for (const server of [newHttp, newHttps]) if (server?.listening) { server.close(); server.closeAllConnections(); }
    let restored = true;
    for (const server of closing) {
      await listen(server, server === httpServer ? state.httpPort : state.httpsPort, state.host)
        .catch(problem => { restored = false; console.error('The previous address could not be opened again:', problem.message); });
    }
    throw new Refusal(400, `${error.message}${restored ? ' Nothing was changed.' : ''}`);
  }
  if (newHttp) state.httpServer = newHttp;
  if (moveHttps) state.httpsServer = newHttps || null;
  setTimeout(() => closing.forEach(server => server.closeAllConnections()), 2000).unref();
  return true;
}

if (!existsSync(startPage)) stop('The build is missing. Run npm run build first.');
await listen(state.httpServer = createHttpServer(handler), state.httpPort, state.host).catch(error => stop(`${error.message} Change HOST (${state.host}) or PORT (${state.httpPort}).`));
console.log(`LocalKit listening on ${listening()}`);
if (inContainer && state.host === '127.0.0.1') console.error('HOST=127.0.0.1 inside a container: ports published by Docker cannot reach LocalKit. Remove HOST and set LOCALKIT_BIND=127.0.0.1 for docker compose instead.');
if (state.httpsEnabled) {
  try {
    await listen(state.httpsServer = createHttpsServer(readCredentials(), handler), state.httpsPort, state.host);
    console.log(`LocalKit listening on https://${urlHost(state.host)}:${state.httpsPort}`);
  } catch (error) {
    console.error(`HTTPS could not start. ${error.message} Continuing on HTTP only; correct this and restart, or apply the settings again in Settings.`);
    Object.assign(state, { httpsEnabled: false, httpsServer: null, httpsProblem: error.message });
  }
}
newSetupCode();
stat(startPage).then(prepareStartPage, () => {});
// The first process of a container gets no default handling for these.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
