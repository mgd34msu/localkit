// Passes a LocalKit server on with one added script, so that a check can break a tool on purpose.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serverRequest } from './target.mjs';

function selfSigned() {
  const folder = mkdtempSync(join(tmpdir(), 'localkit-certificate-'));
  const [key, cert] = ['key.pem', 'cert.pem'].map((name) => join(folder, name));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=localkit.test', '-keyout', key, '-out', cert], { stdio: 'ignore' });
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// The tested server may ask for a password or have a certificate of its own. This one stands in for it without them.
// `script` runs in the page before LocalKit does. A function that returns it is asked for every page. `onRequest` gets the path of every request before it is answered, `onAnswer` the path and the status of the answer. `host`, `secure` and `password` change how the server is reached. `customTools` answers as with LOCALKIT_ALLOW_CUSTOM_TOOLS=1.
export async function alteredServer(origin, { script = '', host = '127.0.0.1', secure = false, password, onRequest, onAnswer, customTools = false } = {}) {
  const upstream = new URL(origin);
  const wanted = password && 'Basic ' + Buffer.from('localkit:' + password).toString('base64');
  // One such server can stand in front of another.
  const own = () => `/altered-${server.address().port}.js`;
  const handler = (request, response) => {
    onRequest?.(request.url);
    if (wanted && request.headers.authorization !== wanted)
      return response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="LocalKit"' }).end();
    if (request.url === own()) return response.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' }).end(typeof script === 'function' ? script() : script);
    const headers = { ...request.headers, host: upstream.host, 'accept-encoding': 'identity' };
    const call = serverRequest(origin, request.url, { method: request.method, headers }, (answer) => {
      onAnswer?.(request.url, answer.statusCode);
      const policy = answer.headers['content-security-policy'];
      if (customTools && policy) answer.headers['content-security-policy'] = policy.replace("'wasm-unsafe-eval'", "$& 'unsafe-eval'");
      if (!script || !/text\/html/.test(answer.headers['content-type'] || '')) {
        response.writeHead(answer.statusCode, answer.headers);
        return answer.pipe(response);
      }
      let page = '';
      answer.setEncoding('utf8').on('data', (part) => (page += part));
      answer.on('end', () => {
        const { 'content-length': length, etag, ...rest } = answer.headers;
        response.writeHead(answer.statusCode, rest).end(page.replace('<head>', `<head><script src="${own()}"></script>`));
      });
    });
    call.on('error', () => response.destroy());
    request.pipe(call);
  };
  const server = secure ? https.createServer(selfSigned(), handler) : http.createServer(handler);
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, host, resolve));
  return {
    origin: `${secure ? 'https' : 'http'}://${host.includes(':') ? `[${host}]` : host}:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
