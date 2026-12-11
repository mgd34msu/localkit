import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createSecureContext } from 'node:tls';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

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
const policy = [
  "default-src 'none'", `script-src 'self' 'wasm-unsafe-eval'${process.env.LOCALKIT_ALLOW_CUSTOM_TOOLS ? " 'unsafe-eval'" : ''}`, "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:", "media-src 'self' blob: data:", "font-src 'self' blob: data:",
  "connect-src 'self' blob: data:", "worker-src 'self' blob:", "frame-src 'self' blob:",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", "object-src 'none'",
].join('; ');

// Server configuration, lowest to highest precedence:
// defaults < persisted settings (localkit-server.json) < .env file < environment variables.
// Keys: HOST, PORT (HTTP), HTTPS_PORT, HTTPS_ENABLED (1/0), TLS_CERT, TLS_KEY,
// LOCALKIT_PASSWORD (or precomputed LOCALKIT_PASSWORD_HASH) for optional Basic auth.
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
function hashPassword(password) {
  const salt = randomBytes(16);
  const key = scryptSync(String(password), salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('hex')}$${key.toString('hex')}`;
}
function verifyPassword(password, stored) {
  try {
    const [scheme, n, r, p, saltHex, keyHex] = String(stored || '').split('$');
    if (scheme !== 'scrypt') return false;
    const key = scryptSync(String(password), Buffer.from(saltHex, 'hex'), 64, { N: Number(n), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem });
    const expected = Buffer.from(keyHex, 'hex');
    return key.length === expected.length && timingSafeEqual(key, expected);
  } catch { return false; }
}
const configFile = resolve(serverDir, 'localkit-server.json');
const legacyBindFile = resolve(serverDir, 'localkit-bind.json');
const tlsDir = resolve(serverDir, 'localkit-tls');
function parseDotEnv(path) {
  const values = {};
  try {
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!match) continue;
      let value = match[2].trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      values[match[1]] = value;
    }
  } catch { /* no .env file */ }
  return values;
}
const dotEnv = parseDotEnv(resolve(serverDir, '.env'));
const envValue = (...keys) => {
  for (const key of keys) {
    if (process.env[key]) return process.env[key];
    if (dotEnv[key]) return dotEnv[key];
  }
  return undefined;
};
function loadPersisted() {
  const persisted = {};
  try { Object.assign(persisted, JSON.parse(readFileSync(configFile, 'utf8'))); } catch { /* first run */ }
  if (!persisted.host) {
    try {
      const legacy = JSON.parse(readFileSync(legacyBindFile, 'utf8'))?.host;
      if (['127.0.0.1', '0.0.0.0'].includes(legacy)) persisted.host = legacy;
    } catch { /* no legacy file */ }
  }
  return persisted;
}
const persisted = loadPersisted();
const uploadedCert = resolve(tlsDir, 'cert.pem');
const uploadedKey = resolve(tlsDir, 'key.pem');
const resolvePath = value => value ? (value.startsWith('/') ? value : resolve(serverDir, value)) : null;
const envCert = resolvePath(envValue('TLS_CERT', 'TLS_CERT_PATH'));
const envKey = resolvePath(envValue('TLS_KEY', 'TLS_KEY_PATH'));
const initialCert = envCert || (persisted.tlsUploaded ? uploadedCert : null);
const initialKey = envKey || (persisted.tlsUploaded ? uploadedKey : null);
const envHttpsEnabled = envValue('HTTPS_ENABLED');
const state = {
  host: envValue('HOST') || persisted.host || '0.0.0.0',
  httpPort: Number(envValue('PORT') || persisted.httpPort || 8318),
  httpsPort: Number(envValue('HTTPS_PORT') || persisted.httpsPort || 443),
  httpsEnabled: envHttpsEnabled != null ? ['1', 'true', 'yes'].includes(envHttpsEnabled.toLowerCase()) : (envCert && envKey ? true : (persisted.httpsEnabled ?? Boolean(initialCert && initialKey))),
  certPath: initialCert,
  keyPath: initialKey,
  httpServer: null,
  httpsServer: null,
};
if (state.host === 'localhost') state.host = '127.0.0.1';
const envPasswordHash = envValue('LOCALKIT_PASSWORD_HASH');
const envPassword = envValue('LOCALKIT_PASSWORD');
state.passwordHash = envPasswordHash || (envPassword ? hashPassword(envPassword) : (persisted.passwordHash || null));
state.passwordSource = (envPasswordHash || envPassword) ? 'env' : state.passwordHash ? 'settings' : null;
function persist() {
  try {
    writeFileSync(configFile, JSON.stringify({
      host: state.host, httpPort: state.httpPort, httpsPort: state.httpsPort, httpsEnabled: state.httpsEnabled,
      tlsUploaded: Boolean(state.certPath === uploadedCert && state.keyPath === uploadedKey),
      passwordHash: state.passwordSource === 'env' ? undefined : (state.passwordHash || undefined),
    }, null, 2));
  } catch { /* persistence is best-effort */ }
}
const loadBuildProfile = () => {
  const base = { profile: process.env.LOCALKIT_PROFILE || 'full', version: 'dev', removedEngines: [] };
  try { return { ...base, ...JSON.parse(readFileSync(resolve(root, 'build-profile.json'), 'utf8')) }; } catch { return base; }
};
const json = (response, value) => response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(value));

const handler = async (request, response) => {
  response.setHeader('Content-Security-Policy', policy);
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  const pathname = decodeURIComponent(new URL(request.url, 'http://localkit.local').pathname);
  if (state.passwordHash && pathname !== '/healthz') {
    const header = request.headers.authorization || '';
    const decoded = header.startsWith('Basic ') ? Buffer.from(header.slice(6), 'base64').toString('utf8') : '';
    const separator = decoded.indexOf(':');
    const authenticated = separator > 0 && verifyPassword(decoded.slice(separator + 1), state.passwordHash);
    if (!authenticated) {
      response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="LocalKit", charset="UTF-8"', 'Content-Type': 'text/plain; charset=utf-8' }).end('LocalKit requires a password.');
      return;
    }
  }
  if (pathname === '/api/bind' || pathname === '/api/server') {
    if (request.method !== 'POST') { response.writeHead(405, { Allow: 'POST' }).end(); return; }
    let body = '';
    request.on('data', chunk => { body += chunk; if (body.length > 512 * 1024) request.destroy(); });
    request.on('end', async () => {
      let payload = {};
      try { payload = JSON.parse(body || '{}'); } catch { payload = null; }
      if (!payload || typeof payload !== 'object') {
        response.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: false, error: 'Expected a JSON object.' }));
        return;
      }
      if (pathname === '/api/bind') {
        const next = payload.host === 'localhost' ? '127.0.0.1' : payload.host;
        if (!['127.0.0.1', '0.0.0.0'].includes(next)) {
          response.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: false, error: 'host must be 127.0.0.1 or 0.0.0.0' }));
          return;
        }
        // Reply first, then rebind: a LAN client switching to 127.0.0.1 loses its
        // socket when the old listener closes, and must still get this response.
        response.on('finish', () => { applyServerConfig({ host: next }).catch(error => console.error('Rebind failed:', error.message)); });
        json(response, { ok: true, host: next, port: state.httpPort });
        return;
      }
      const issue = serverPayloadIssues(payload);
      if (issue) {
        response.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: false, error: issue }));
        return;
      }
      const nextHost = payload.host === 'localhost' ? '127.0.0.1' : (payload.host ?? state.host);
      const nextHttpPort = validPort(payload.httpPort ?? state.httpPort, state.httpPort);
      const nextHttpsPort = validPort(payload.httpsPort ?? state.httpsPort, state.httpsPort);
      const nextHttpsEnabled = payload.httpsEnabled == null ? state.httpsEnabled : Boolean(payload.httpsEnabled);
      try {
        if (nextHttpPort !== state.httpPort) await assertPortFree(nextHttpPort, nextHost);
        if (nextHttpsEnabled && (!state.httpsEnabled || nextHttpsPort !== state.httpsPort)) await assertPortFree(nextHttpsPort, nextHost);
      } catch (error) {
        response.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: false, error: error.message }));
        return;
      }
      // Reply first, then rebind: closing the old listener waits for this
      // response to finish, and drops this socket, so awaiting the rebind
      // here would deadlock or lose the reply. Validation and port-conflict
      // preflight above cover the common failures with a real 400; anything
      // else rolls back inside applyServerConfig and is logged server-side.
      response.on('finish', () => { applyServerConfig(payload).catch(error => console.error('Server settings failed:', error.message)); });
      json(response, { ok: true, host: nextHost, httpPort: nextHttpPort, httpsPort: nextHttpsPort, httpsEnabled: nextHttpsEnabled, hasPassword: payload.password != null ? true : payload.clearPassword ? false : Boolean(state.passwordHash) });
    });
    return;
  }
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  try {
    if (pathname === '/healthz') { const bp = loadBuildProfile(); return json(response, { ok: true, version: bp.version, appVersion: bp.appVersion || 'dev', profile: bp.profile, host: state.host, port: state.httpPort, httpsPort: state.httpsPort, httpsEnabled: state.httpsEnabled, hasPassword: Boolean(state.passwordHash), uptimeSec: Math.floor((Date.now() - startedAt) / 1000) }); }
    if (pathname === '/api/stats') {
      const bp = loadBuildProfile();
      return json(response, {
        version: bp.version, appVersion: bp.appVersion || 'dev', profile: bp.profile, removedEngines: bp.removedEngines || [], host: state.host, port: state.httpPort,
        httpsPort: state.httpsPort, httpsEnabled: state.httpsEnabled, tlsHasCert: Boolean(state.certPath && state.keyPath),
        hasPassword: Boolean(state.passwordHash), passwordSource: state.passwordSource,
        startedAt: new Date(startedAt).toISOString(), uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
        requests: stats.requests, bytesServed: stats.bytes, topPaths: [...stats.paths].sort((a, b) => b[1] - a[1]).slice(0, 10),
      });
    }
    stats.requests++;
    stats.paths.set(pathname, (stats.paths.get(pathname) || 0) + 1);
    if (pathname === '/lan-request.js') {
      response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src http: https:");
    }
    const filename = resolve(root, pathname === '/' ? './index.html' : '.' + pathname);
    if (!filename.startsWith(root + sep)) {
      response.writeHead(404).end();
      return;
    }
    const details = await stat(filename);
    if (!details.isFile()) {
      response.writeHead(404).end();
      return;
    }
    stats.bytes += details.size;
    response.writeHead(200, {
      'Content-Type': types[extname(filename)] || 'application/octet-stream',
      'Content-Length': details.size,
      'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    if (request.method === 'HEAD') response.end();
    else createReadStream(filename).on('error', () => response.destroy()).pipe(response);
  } catch (error) {
    response.writeHead(['URIError', 'TypeError'].includes(error.name) ? 400 : 404).end();
  }
};

const listenOn = (server, port, host) => new Promise((resolvePromise, rejectPromise) => {
  const onError = error => rejectPromise(error.code === 'EACCES'
    ? new Error(`Port ${port} needs elevated permission. Use a port above 1024, or run the server with permission to bind low ports.`)
    : error);
  server.once('error', onError);
  server.listen(port, host, () => { server.removeListener('error', onError); resolvePromise(); });
});
const closeServer = server => new Promise(resolvePromise => {
  if (!server?.listening) return resolvePromise();
  server.close(() => resolvePromise());
  // Keep-alive sockets that keep polling would otherwise hold the listener open
  // until their timeout; drop them so the rebind completes immediately.
  server.closeAllConnections?.();
});
async function assertPortFree(port, host) {
  const probe = createHttpServer();
  try {
    await listenOn(probe, port, host);
  } catch (error) {
    throw new Error(error.code === 'EADDRINUSE' ? `Port ${port} on ${host} is already in use.` : error.message);
  }
  await closeServer(probe);
}
function readTlsCredentials(certPath, keyPath) {
  if (!certPath || !existsSync(certPath)) throw new Error('TLS certificate file is missing. Upload a certificate or set TLS_CERT.');
  if (!keyPath || !existsSync(keyPath)) throw new Error('TLS key file is missing. Upload a key or set TLS_KEY.');
  return { cert: readFileSync(certPath), key: readFileSync(keyPath) };
}
async function startHttps(certPath, keyPath) {
  const credentials = readTlsCredentials(certPath, keyPath);
  const server = createHttpsServer(credentials, handler);
  await listenOn(server, state.httpsPort, state.host);
  return server;
}
const validPort = (value, fallback) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : fallback;
};
function serverPayloadIssues(payload = {}) {
  const nextHost = payload.host === 'localhost' ? '127.0.0.1' : (payload.host ?? state.host);
  if (!['127.0.0.1', '0.0.0.0'].includes(nextHost)) return 'Host must be 127.0.0.1 or 0.0.0.0.';
  const nextHttpPort = validPort(payload.httpPort ?? state.httpPort, state.httpPort);
  const nextHttpsPort = validPort(payload.httpsPort ?? state.httpsPort, state.httpsPort);
  const nextHttpsEnabled = payload.httpsEnabled == null ? state.httpsEnabled : Boolean(payload.httpsEnabled);
  if (nextHttpsEnabled && nextHttpPort === nextHttpsPort) return 'HTTP and HTTPS ports must be different.';
  const replacingCreds = typeof payload.certText === 'string' || typeof payload.keyText === 'string';
  if (replacingCreds) {
    if (!payload.certText || !payload.keyText) return 'Upload both the certificate and the key, or neither.';
    try { createSecureContext({ cert: payload.certText, key: payload.keyText }); }
    catch { return 'Certificate and key do not form a valid pair. Nothing was changed.'; }
  }
  const certPath = replacingCreds ? uploadedCert : state.certPath;
  const keyPath = replacingCreds ? uploadedKey : state.keyPath;
  if (nextHttpsEnabled && (!certPath || !keyPath)) return 'HTTPS needs a certificate and key. Upload them in Settings or set TLS_CERT and TLS_KEY.';
  if (payload.password != null || payload.clearPassword) {
    if (state.passwordSource === 'env') return 'The password is set by LOCALKIT_PASSWORD or LOCALKIT_PASSWORD_HASH and cannot be changed in Settings.';
    if (payload.password != null && (typeof payload.password !== 'string' || payload.password.length < 8)) return 'Password must be at least 8 characters.';
  }
  return null;
}
async function applyServerConfig(payload = {}) {
  // Reject bad input (including an invalid cert/key pair) before anything is
  // written to disk or any listener is touched.
  const issue = serverPayloadIssues(payload);
  if (issue) throw new Error(issue);
  const nextHost = payload.host === 'localhost' ? '127.0.0.1' : (payload.host ?? state.host);
  const nextHttpPort = validPort(payload.httpPort ?? state.httpPort, state.httpPort);
  const nextHttpsPort = validPort(payload.httpsPort ?? state.httpsPort, state.httpsPort);
  const nextHttpsEnabled = payload.httpsEnabled == null ? state.httpsEnabled : Boolean(payload.httpsEnabled);
  let certPath = state.certPath;
  let keyPath = state.keyPath;
  const replacingCreds = typeof payload.certText === 'string' || typeof payload.keyText === 'string';
  if (replacingCreds) {
    mkdirSync(tlsDir, { recursive: true });
    writeFileSync(uploadedCert, payload.certText, { mode: 0o644 });
    writeFileSync(uploadedKey, payload.keyText, { mode: 0o600 });
    certPath = uploadedCert;
    keyPath = uploadedKey;
  }
  const hostChanged = nextHost !== state.host;
  const httpPortChanged = nextHttpPort !== state.httpPort;
  const httpsChanged = replacingCreds || nextHttpsPort !== state.httpsPort || nextHttpsEnabled !== state.httpsEnabled;
  const previous = {
    host: state.host, httpPort: state.httpPort, httpsPort: state.httpsPort,
    httpsEnabled: state.httpsEnabled, certPath: state.certPath, keyPath: state.keyPath,
    passwordHash: state.passwordHash, passwordSource: state.passwordSource,
  };
  if (payload.password != null || payload.clearPassword) {
    state.passwordHash = payload.clearPassword ? null : hashPassword(payload.password);
    state.passwordSource = state.passwordHash ? 'settings' : null;
  }
  try {
    state.host = nextHost;
    state.certPath = certPath;
    state.keyPath = keyPath;
    let httpsServer = state.httpsServer;
    if (hostChanged) {
      const previousHttps = httpsServer;
      await closeServer(state.httpServer);
      if (previousHttps) await closeServer(previousHttps);
      state.httpServer = createHttpServer(handler);
      await listenOn(state.httpServer, nextHttpPort, nextHost);
      state.httpPort = nextHttpPort;
      state.httpsPort = nextHttpsPort;
      httpsServer = null;
      if (nextHttpsEnabled) httpsServer = await startHttps(certPath, keyPath);
    } else {
      if (httpsChanged) {
        if (httpsServer) { await closeServer(httpsServer); httpsServer = null; }
        state.httpsPort = nextHttpsPort;
        if (nextHttpsEnabled) httpsServer = await startHttps(certPath, keyPath);
      }
      if (httpPortChanged) {
        const replacement = createHttpServer(handler);
        await listenOn(replacement, nextHttpPort, nextHost);
        await closeServer(state.httpServer);
        state.httpServer = replacement;
        state.httpPort = nextHttpPort;
      }
    }
    state.httpsServer = httpsServer;
    state.httpsEnabled = nextHttpsEnabled;
    state.httpsPort = nextHttpsPort;
    persist();
    console.log(`LocalKit listening on http://${state.host}:${state.httpPort}${state.httpsEnabled ? ` and https://${state.host}:${state.httpsPort}` : ''}`);
    return { host: state.host, httpPort: state.httpPort, httpsPort: state.httpsPort, httpsEnabled: state.httpsEnabled };
  } catch (error) {
    // A failed rebind must not leave the server dead or half-applied: restore
    // the previous fields and listen on the previous addresses again.
    console.error('Server settings failed, rolling back:', error.message);
    state.host = previous.host;
    state.httpPort = previous.httpPort;
    state.httpsPort = previous.httpsPort;
    state.httpsEnabled = previous.httpsEnabled;
    state.certPath = previous.certPath;
    state.keyPath = previous.keyPath;
    state.passwordHash = previous.passwordHash;
    state.passwordSource = previous.passwordSource;
    try {
      // If the original HTTP listener is still healthy (the failure happened
      // before it was swapped), keep it: closing it would also drop any
      // in-flight request that triggered this apply.
      const httpAddr = state.httpServer?.listening ? state.httpServer.address() : null;
      if (!(httpAddr && httpAddr.port === previous.httpPort && httpAddr.address === previous.host)) {
        await closeServer(state.httpServer);
        state.httpServer = createHttpServer(handler);
        await listenOn(state.httpServer, previous.httpPort, previous.host);
      }
    } catch (rollbackError) {
      console.error('Rollback HTTP failed:', rollbackError.message);
    }
    try {
      const httpsAddr = state.httpsServer?.listening ? state.httpsServer.address() : null;
      const httpsHealthy = httpsAddr && httpsAddr.port === previous.httpsPort && httpsAddr.address === previous.host;
      if (!previous.httpsEnabled) {
        if (state.httpsServer?.listening) await closeServer(state.httpsServer);
        state.httpsServer = null;
      } else if (!httpsHealthy) {
        await closeServer(state.httpsServer);
        state.httpsServer = null;
        state.httpsServer = await startHttps(previous.certPath, previous.keyPath);
      }
    } catch (rollbackError) {
      console.error('Rollback HTTPS failed:', rollbackError.message);
      state.httpsServer = null;
      state.httpsEnabled = false;
    }
    throw error;
  }
}

try {
  await stat(resolve(root, 'index.html'));
} catch {
  console.error('LocalKit build is missing. Run npm run build before starting.');
  process.exit(1);
}
state.httpServer = createHttpServer(handler);
await listenOn(state.httpServer, state.httpPort, state.host);
console.log(`LocalKit listening on http://${state.host}:${state.httpPort}`);
if (state.httpsEnabled) {
  try {
    state.httpsServer = await startHttps(state.certPath, state.keyPath);
    console.log(`LocalKit listening on https://${state.host}:${state.httpsPort}`);
  } catch (error) {
    console.error(`HTTPS could not start (${error.message}). Continuing on HTTP only; fix TLS_CERT/TLS_KEY or the uploaded files, then re-apply in Settings.`);
    state.httpsEnabled = false;
    state.httpsServer = null;
  }
}
