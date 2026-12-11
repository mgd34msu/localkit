import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

await mkdir('dist/pdf-assets', { recursive: true });
for (const directory of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  await cp('node_modules/pdfjs-dist/' + directory, 'dist/pdf-assets/' + directory, { recursive: true });
}

const entry = await readFile('dist/index.html', 'utf8');
const files = await readdir('dist/assets');
const version = createHash('sha256').update(entry + files.sort().join('\n')).digest('hex').slice(0, 16);
const preload = ['/', '/favicon.svg', '/manifest.webmanifest', ...Array.from(entry.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g), match => match[1])];
await writeFile('dist/sw.js', `
const cacheName = 'localkit-${version}';
const preload = ${JSON.stringify(preload)};
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(preload)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('localkit-') && key !== cacheName).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  const pathname = new URL(event.request.url).pathname;
  if (pathname === '/healthz' || pathname.startsWith('/api/')) return;
  const navigation = event.request.mode === 'navigate';
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const key = navigation ? '/' : event.request;
    if (!navigation) {
      const cached = await cache.match(key);
      if (cached) return cached;
    }
    try {
      const response = await fetch(event.request);
      if (response.ok) await cache.put(key, response.clone());
      return response;
    } catch (error) {
      return await cache.match(key) || Response.error();
    }
  })());
});
`);

if (process.env.LOCALKIT_PROFILE !== 'slim') {
  await mkdir('dist/libarchive', { recursive: true });
  await cp('node_modules/libarchive.js/dist/worker-bundle.js', 'dist/libarchive/worker-bundle.js');
  await cp('node_modules/libarchive.js/dist/libarchive.wasm', 'dist/libarchive/libarchive.wasm');
}
// Slim profile: drop heavy optional engines (TeX, OCR data, ffmpeg/DuckDB/SQLite wasm).
// Tools needing them still load but report a load error when run.
const profile = process.env.LOCALKIT_PROFILE === 'slim' ? 'slim' : 'full';
const removedEngines = [];
if (profile === 'slim') {
  await rm('dist/busytex', { recursive: true, force: true });
  await rm('dist/ocr', { recursive: true, force: true });
  await rm('dist/libarchive', { recursive: true, force: true });
  for (const name of await readdir('dist/assets')) {
    if (/ffmpeg-core|duckdb|sql-wasm|emscripten-module|libarchive-.*\.wasm/i.test(name)) {
      await rm('dist/assets/' + name, { force: true });
      removedEngines.push(name);
    }
  }
}
const appVersion = JSON.parse(await readFile('package.json', 'utf8')).version || 'dev';
await writeFile('dist/build-profile.json', JSON.stringify({ profile, version, appVersion, builtAt: new Date().toISOString(), removedEngines }, null, 2));
// Builds keep previous hashed chunks (emptyOutDir: false) so open tabs survive a redeploy;
// prune chunks older than a day so dist does not grow without bound.
{
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  for (const name of await readdir('dist/assets')) {
    try {
      const info = await stat('dist/assets/' + name);
      if (info.isFile() && info.mtimeMs < cutoff) await rm('dist/assets/' + name);
    } catch { /* already gone */ }
  }
}
