import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./dist/', import.meta.url)).replace(/\/$/, '');
const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || '0.0.0.0';
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm',
};
const policy = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:", "media-src 'self' blob: data:", "font-src 'self' blob: data:",
  "connect-src 'self' blob: data:", "worker-src 'self' blob:", "frame-src 'self' blob:",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", "object-src 'none'",
].join('; ');

try {
  await stat(resolve(root, 'index.html'));
} catch {
  console.error('LocalKit build is missing. Run npm run build before starting.');
  process.exit(1);
}

createServer(async (request, response) => {
  response.setHeader('Content-Security-Policy', policy);
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localkit.local').pathname);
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
}).listen(port, host, () => console.log(`LocalKit listening on http://${host}:${port}`));
